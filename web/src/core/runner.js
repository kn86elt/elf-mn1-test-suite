// TestRunner: one test at a time, explicit states, full teardown on switch.
//
// States: Idle -> Ready -> Running <-> Paused -> Stopping -> Idle, and Error.
// Display tests become Running as soon as they are drawn (no sound, no flashing);
// audio tests stay Ready until the user starts playback.

import { checkParams } from './catalog.js';
import { FrameStats } from './stats.js';
import { Unsupported } from '../display/patterns.js';
import { regionAt, regionLabel } from '../audio/player.js';
import { CheckerDemo } from '../demo/renderer.js';

export const STATES = ['Idle', 'Ready', 'Running', 'Paused', 'Stopping', 'Error'];

export class TestRunner {
  /**
   * @param {object} env  { patterns, pixelCanvas, player, assetUrl(path), audioRegions(id) }
   */
  constructor(env) {
    this.env = env;
    this.state = 'Idle';
    this.test = null;
    this.params = null;
    this.handler = null;
    this.error = null;
    this.listeners = new Set();
    this.serial = 0; // invalidates async work of a closed test
    this.releasing = null; // the teardown in progress
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this);
  }

  setState(s, error = null) {
    this.state = s;
    this.error = error;
    this.emit();
  }

  /** @param {{assetIndex?: number}} opts  which of test.assets an audio test plays */
  async open(test, params = {}, opts = {}) {
    const serial = ++this.serial; // before the wait: a newer open() supersedes this one
    await this.release();
    if (serial !== this.serial) return;
    this.test = test;
    try {
      this.params = checkParams(test, params);
      const Handler = HANDLERS[test.renderer];
      if (!Handler) throw new Error(`renderer ${test.renderer} is not available on the web`);
      this.handler = new Handler(this, test);
      if ('assetIndex' in this.handler && opts.assetIndex > 0 && opts.assetIndex < test.assets.length) this.handler.assetIndex = opts.assetIndex;
      this.setState('Ready');
      await this.handler.enter(this.params);
      if (serial !== this.serial) return;
      this.emit();
    } catch (e) {
      if (serial === this.serial) this.fail(e);
    }
  }

  async setParam(name, value) {
    if (!this.test || this.state === 'Error' || this.state === 'Stopping') return;
    try {
      const params = checkParams(this.test, { ...this.params, [name]: value });
      this.params = params;
      await this.handler.update(params);
      this.emit();
    } catch (e) {
      this.fail(e);
    }
  }

  async start() {
    if (!this.handler || !['Ready', 'Paused'].includes(this.state)) return;
    try {
      await this.handler.start();
    } catch (e) {
      this.fail(e);
    }
  }

  pause() {
    if (this.state === 'Running' && this.handler?.pause) this.handler.pause();
  }

  /** Stop playback/animation but keep the test open. */
  async stop() {
    if (!this.handler || !['Running', 'Paused'].includes(this.state)) return;
    await this.handler.stop();
  }

  /** Advance a live renderer by one paused frame when it supports stepping. */
  stepFrame() {
    if (this.state === 'Paused') this.handler?.stepFrame?.();
  }

  /** Reset a live renderer's time without changing its parameters. */
  reset() {
    if (this.handler?.reset) this.handler.reset();
  }

  async close() {
    this.serial++;
    await this.release();
  }

  /** Dispose the open test once; overlapping callers share the same wait. */
  release() {
    this.releasing ??= this.disposeCurrent().finally(() => { this.releasing = null; });
    return this.releasing;
  }

  async disposeCurrent() {
    if (!this.handler) {
      this.test = null;
      if (this.state !== 'Idle') this.setState('Idle');
      return;
    }
    const h = this.handler;
    this.setState('Stopping');
    try {
      await h.dispose();
    } finally {
      this.handler = null;
      this.test = null;
      this.params = null;
      this.setState('Idle');
    }
  }

  async fail(e) {
    console.error(e);
    try {
      await this.handler?.dispose();
    } catch { /* already failing */ }
    this.handler = null;
    this.setState('Error', e?.message ?? String(e));
  }

  /** Called by PixelCanvas on resize / rotation. */
  resized() {
    if (this.handler?.resized) {
      try { this.handler.resized(); } catch (e) { this.fail(e); }
    }
  }

  status() {
    return this.handler?.status?.() ?? null;
  }
}

// ---------------------------------------------------------------- handlers

class StaticPattern {
  constructor(runner, test) {
    this.r = runner;
    this.test = test;
    this.unsupported = null;
  }

  async enter(params) {
    this.params = params;
    this.draw();
    this.r.setState('Running');
  }

  async update(params) {
    this.params = params;
    this.draw();
  }

  resized() {
    this.draw();
  }

  draw() {
    const { patterns, pixelCanvas } = this.r.env;
    const w = pixelCanvas.width, h = pixelCanvas.height;
    if (w < 1 || h < 1) return;
    const params = this.test.renderer === 'monoscope' ? { ...this.params, id: this.test.id } : this.params;
    try {
      pixelCanvas.put(patterns.render(this.test.renderer, params, w, h));
      this.unsupported = null;
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      this.unsupported = e.message;
      const img = patterns.render('solid', { color: [0, 0, 0] }, w, h);
      patterns.drawText(img, 8, 8, `UNSUPPORTED AT ${w}X${h}: ${e.message}`, 2, [255, 255, 255]);
      pixelCanvas.put(img);
    }
  }

  async start() {}
  async stop() {}
  async dispose() {}

  status() {
    return this.unsupported ? { unsupported: this.unsupported } : {};
  }
}

class Motion {
  constructor(runner, test) {
    this.r = runner;
    this.test = test;
    this.stats = new FrameStats();
    this.raf = 0;
    this.offsetMs = 0; // accumulated running time before the current run
    this.runStart = null;
  }

  async enter(params) {
    this.params = params;
    this.drawAt(0);
    await this.start();
  }

  async update(params) {
    this.params = params;
    this.stats.reset();
    if (this.r.state !== 'Running') this.drawAt(this.offsetMs / 1000);
  }

  resized() {
    if (this.r.state !== 'Running') this.drawAt(this.offsetMs / 1000);
  }

  async start() {
    this.runStart = performance.now();
    this.stats.reset();
    const loop = (t) => {
      this.stats.tick(t);
      this.drawAt((this.offsetMs + (t - this.runStart)) / 1000);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    this.r.setState('Running');
  }

  pause() {
    cancelAnimationFrame(this.raf);
    this.offsetMs += performance.now() - this.runStart;
    this.r.setState('Paused');
  }

  async stop() {
    if (this.r.state === 'Running') this.pause();
  }

  async dispose() {
    cancelAnimationFrame(this.raf);
  }

  /** Position from elapsed time (not frame count): x(t) in integer pixels. */
  static position(tSec, speed, travel, wrap) {
    if (travel <= 0) return 0;
    const d = speed * tSec;
    if (wrap === 'loop') return Math.floor(d % travel);
    const p = d % (2 * travel);
    return Math.floor(p < travel ? p : 2 * travel - p);
  }

  drawAt(tSec) {
    const { pixelCanvas } = this.r.env;
    const ctx = pixelCanvas.ctx;
    const w = pixelCanvas.width, h = pixelCanvas.height;
    const size = Math.min(this.params.sizePx, Math.floor(h / 3), w);
    const wrap = this.params.wrap;
    const travel = wrap === 'loop' ? w + size : w - size;
    let x = Motion.position(tSec, this.params.speedPxPerSec, travel, wrap);
    if (wrap === 'loop') x -= size;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    // top third: tall bar (tearing); middle third: square (blur / ghosting)
    ctx.fillRect(x + Math.floor(size / 2) - 4, 0, 8, Math.floor(h / 3));
    ctx.fillRect(x, Math.floor(h / 2 - size / 2), size, size);
    ctx.fillStyle = '#404040';
    ctx.fillRect(0, Math.floor((h * 5) / 6), w, 1);
    this.x = x;
  }

  status() {
    return { frame: this.stats.summary(), x: this.x };
  }
}

class Pcm {
  constructor(runner, test) {
    this.r = runner;
    this.test = test;
    this.assetIndex = 0;
    this.raf = 0;
    this.lastResult = null;
  }

  get asset() {
    return this.test.assets[this.assetIndex];
  }

  async enter(params) {
    this.params = params;
    this.drawIdle();
  }

  async update(params) {
    this.params = params;
  }

  async selectAsset(i) {
    if (i === this.assetIndex) return;
    await this.stop();
    this.assetIndex = i;
    this.lastResult = null; // the result belonged to the previous asset
    this.r.emit();
  }

  resized() {
    this.drawIdle();
  }

  drawIdle() {
    const { pixelCanvas } = this.r.env;
    pixelCanvas.ctx.fillStyle = '#101418';
    pixelCanvas.ctx.fillRect(0, 0, pixelCanvas.width, pixelCanvas.height);
  }

  async start() {
    const { player, assetUrl } = this.r.env;
    await player.ensureContext(); // inside the user gesture
    const buffer = await player.load(assetUrl(this.asset));
    if (this.r.handler !== this) return;
    player.play(buffer, {
      onended: () => {
        cancelAnimationFrame(this.raf);
        this.lastResult = 'ended';
        if (this.r.handler === this) this.r.setState('Ready');
      },
    });
    this.lastResult = null;
    this.r.setState('Running');
    const tick = () => {
      this.r.emit();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  async stop() {
    cancelAnimationFrame(this.raf);
    await this.r.env.player.stop();
    if (this.r.handler === this && this.r.state === 'Running') {
      this.lastResult = 'stopped';
      this.r.setState('Ready');
    }
  }

  async dispose() {
    cancelAnimationFrame(this.raf);
    await this.r.env.player.release();
  }

  status() {
    const { player, audioRegions } = this.r.env;
    const pos = player.position();
    const id = this.asset.replace(/^audio\//, '').replace(/\.wav$/, '');
    const regions = audioRegions(id);
    const region = pos === null ? null : regionAt(regions, pos);
    return {
      asset: this.asset,
      assetIndex: this.assetIndex,
      position: pos,
      duration: player.voice?.duration ?? null,
      region: region ? regionLabel(region) : null,
      lastResult: this.lastResult,
      audio: player.info(),
    };
  }
}

/** A11: low-luminance rectangle change + short beep, every periodSec, for a fixed number of cycles. */
class AvSync {
  static CYCLES = 10;
  static FLASH_MS = 100;

  constructor(runner, test) {
    this.r = runner;
    this.test = test;
    this.timers = [];
    this.flashes = []; // performance.now() times of the visual change
    this.raf = 0;
    this.stats = new FrameStats();
    this.cycle = 0;
    this.log = [];
    this.lastResult = null; // ended | stopped, like Pcm
  }

  async enter(params) {
    this.params = params;
    this.draw(false);
  }

  async update(params) {
    this.params = params;
  }

  resized() {
    this.draw(false);
  }

  draw(on) {
    const { pixelCanvas } = this.r.env;
    const ctx = pixelCanvas.ctx;
    const w = pixelCanvas.width, h = pixelCanvas.height;
    const s = Math.floor(Math.min(w, h) / 6);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = on ? '#606060' : '#181818';
    ctx.fillRect(Math.floor((w - s) / 2), Math.floor((h - s) / 2), s, s);
  }

  async start() {
    const { player, assetUrl } = this.r.env;
    await player.ensureContext();
    this.buffer = await player.load(assetUrl(this.test.assets[0]));
    if (this.r.handler !== this) return;
    this.cycle = 0;
    this.log = [];
    this.flashes = [];
    this.stats.reset();
    this.lastResult = null;
    this.r.setState('Running');
    this.scheduleNext(player.ctx.currentTime + 0.5);
    const loop = (t) => {
      this.stats.tick(t);
      const now = performance.now();
      this.draw(this.flashes.some((f) => now >= f && now < f + AvSync.FLASH_MS));
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  scheduleNext(when) {
    const { player } = this.r.env;
    if (this.cycle >= AvSync.CYCLES) {
      this.finish('ended');
      return;
    }
    this.cycle++;
    player.play(this.buffer, { when });
    let perf = player.contextTimeToPerformance(when);
    const method = perf === null ? 'currentTime-estimate' : 'getOutputTimestamp';
    if (perf === null) perf = performance.now() + (when - player.ctx.currentTime) * 1000;
    this.flashes = [...this.flashes.filter((f) => f > performance.now() - 1000), perf];
    this.log.push({ cycle: this.cycle, audioTime: when, flashPerformanceMs: perf, method });
    const nextWhen = when + this.params.periodSec;
    const delayMs = (nextWhen - player.ctx.currentTime - 0.3) * 1000;
    this.timers.push(setTimeout(() => this.scheduleNext(nextWhen), Math.max(0, delayMs)));
  }

  stop() { return this.finish('stopped'); }

  async finish(result) {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    cancelAnimationFrame(this.raf);
    this.draw(false);
    await this.r.env.player.stop();
    if (this.r.handler === this && this.r.state === 'Running') {
      this.lastResult = result;
      this.r.setState('Ready');
    }
  }

  async dispose() {
    this.timers.forEach(clearTimeout);
    cancelAnimationFrame(this.raf);
    await this.r.env.player.release();
  }

  status() {
    return {
      cycle: this.cycle,
      cycles: AvSync.CYCLES,
      frame: this.stats.summary(),
      audio: this.r.env.player.info(),
      method: this.log.at(-1)?.method ?? null,
      lastResult: this.lastResult,
    };
  }
}

const STATIC = [
  'monoscope', 'solid', 'colorBars', 'gradient', 'nearLevels', 'pixelPattern', 'text',
  'gammaCheck', 'colorDifference', 'uniformGrid', 'stripeBands',
];
const HANDLERS = {
  ...Object.fromEntries(STATIC.map((r) => [r, StaticPattern])),
  motion: Motion,
  pcm: Pcm,
  avSync: AvSync,
  checkerDemo: CheckerDemo,
};

export { Motion };
