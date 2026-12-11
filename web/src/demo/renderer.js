import { FrameStats } from '../core/stats.js';
import { resizeBall, SCENE } from './scene.js';
import { getDemoGL } from './gl.js';
import {
  createCrtSettingsStore, crtEffectsEnabled, normalizeCrtSettings, originalResolution,
} from './crt.js';

const crtSettingsStore = createCrtSettingsStore();

export function advanceSceneTime(elapsedMs, speed) {
  return Math.min(Math.max(0, elapsedMs), 250) / 1000 * speed;
}

export class CheckerDemo {
  constructor(runner, test) {
    this.r = runner;
    this.test = test;
    this.params = { ...SCENE.defaults };
    this.crt = crtSettingsStore.load();
    this.canvas = runner.env.glCanvas;
    this.screen = runner.env.pixelCanvas.canvas;
    this.gl = getDemoGL(this.canvas);
    this.stats = new FrameStats();
    this.raf = 0;
    this.offsetSec = 0;
    this.motionStart = null; // where the ball was when its size changed
    this.aspect = 16 / 9; // of the last picture
    this.lastTimestamp = null;
    this.canvasInfo = null;
    this.contextError = null;
    this.onLost = () => this.handleContextLost();
    this.onRestored = (error) => this.handleContextRestored(error);
  }

  async enter(params) {
    this.params = params;
    this.gl.onContextLost = this.onLost;
    this.gl.onContextRestored = this.onRestored;
    if (this.gl.supported) {
      this.screen.hidden = true;
      this.canvas.hidden = false;
      this.pixelObserver = this.r.env.observeDevicePixels(this.canvas, (info) => {
        this.canvasInfo = info;
        this.resizeWebGL();
        if (this.r.state !== 'Running') this.drawAt(this.offsetSec);
        this.r.emit();
      });
    } else {
      this.canvas.hidden = true;
      this.screen.hidden = false;
      this.drawUnsupported();
    }
    this.drawAt(0);
    await this.start();
  }

  sceneTime() {
    return this.offsetSec;
  }

  advanceClock(timestamp = performance.now()) {
    if (this.r.state !== 'Running' || this.lastTimestamp === null) return this.offsetSec;
    this.offsetSec += advanceSceneTime(timestamp - this.lastTimestamp, this.params.speed);
    this.lastTimestamp = timestamp;
    return this.offsetSec;
  }

  async update(params) {
    const previous = this.params;
    const wasRunning = this.r.state === 'Running';
    const now = performance.now();
    if (wasRunning) this.advanceClock(now);
    if (params.ballSize !== previous.ballSize && params.background === previous.background) {
      this.motionStart = resizeBall(this.offsetSec, params.background, this.aspect, previous.floorCells,
        previous.ballSize, params.ballSize, this.motionStart);
    } else if (params.background !== previous.background) this.motionStart = null;
    this.params = params;
    if (wasRunning) {
      this.lastTimestamp = now;
    }
    this.stats.reset();
    if (params.resolutionScale !== previous.resolutionScale) this.resizeWebGL();
    if (!wasRunning) this.drawAt(this.offsetSec);
  }

  setCrtSettings(settings) {
    const previousSettings = this.crt;
    const previous = crtEffectsEnabled(previousSettings);
    this.crt = crtSettingsStore.save(normalizeCrtSettings(settings));
    const next = crtEffectsEnabled(this.crt);
    this.stats.reset();
    if (previous !== next || this.crt.monitor !== previousSettings.monitor) this.resizeWebGL();
    if (this.r.state !== 'Running') this.drawAt(this.offsetSec);
    return this.crt;
  }

  resized() {
    if (!this.gl.supported) {
      this.drawUnsupported();
      return;
    }
    if (this.canvasInfo) this.resizeWebGL();
    if (this.r.state !== 'Running') this.drawAt(this.offsetSec);
  }

  resizeWebGL() {
    if (!this.canvasInfo || !this.gl.supported) return;
    const { width, height } = this.canvasInfo;
    if (crtEffectsEnabled(this.crt)) {
      this.gl.setSize(width, height);
      return;
    }
    const resolution = originalResolution(width, height, 'none', this.params.resolutionScale);
    this.gl.setSize(resolution.width, resolution.height);
  }

  drawUnsupported() {
    const { pixelCanvas, patterns } = this.r.env;
    const width = Math.max(1, pixelCanvas.width);
    const height = Math.max(1, pixelCanvas.height);
    const img = patterns.render('solid', { color: [0, 0, 0] }, width, height);
    patterns.drawText(img, 8, 8, 'WEBGL2 NOT AVAILABLE', 2, [255, 255, 255]);
    pixelCanvas.put(img);
  }

  drawAt(t) {
    if (!this.gl.supported) {
      this.drawUnsupported();
      return;
    }
    const params = { ...this.params, motionStart: this.motionStart };
    const info = this.canvasInfo ?? this.r.env.pixelCanvas.info;
    const outputWidth = info.width || this.canvas.width;
    const outputHeight = info.height || this.canvas.height;
    if (crtEffectsEnabled(this.crt)) {
      const source = originalResolution(outputWidth, outputHeight, this.crt.monitor, this.params.resolutionScale);
      this.aspect = source.width / source.height;
      this.gl.drawWithCrt(t, outputWidth, outputHeight, source.width, source.height, params, this.crt);
      return;
    }
    const resolution = originalResolution(outputWidth, outputHeight, 'none', this.params.resolutionScale);
    this.aspect = resolution.width / resolution.height;
    this.gl.draw(t, resolution.width, resolution.height, params);
  }

  startLoop() {
    cancelAnimationFrame(this.raf);
    const loop = (timestamp) => {
      if (this.r.state !== 'Running' || this.contextError) return;
      this.stats.tick(timestamp);
      this.drawAt(this.advanceClock(timestamp));
      if (this.stats.intervals.length % 10 === 0) this.r.emit();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  async start() {
    if (!this.gl.supported) {
      this.r.setState('Running');
      return;
    }
    this.lastTimestamp = performance.now();
    this.stats.reset();
    this.r.setState('Running');
    this.startLoop();
  }

  pause() {
    if (this.r.state !== 'Running') return;
    this.advanceClock();
    this.lastTimestamp = null;
    cancelAnimationFrame(this.raf);
    this.r.setState('Paused');
  }

  async stop() {
    this.pause();
  }

  stepFrame() {
    if (this.r.state !== 'Paused') return;
    this.offsetSec += (1 / 60) * this.params.speed;
    this.drawAt(this.offsetSec);
  }

  reset() {
    this.offsetSec = 0;
    this.motionStart = null;
    if (this.r.state === 'Running') this.lastTimestamp = performance.now();
    this.drawAt(0);
  }

  async dispose() {
    cancelAnimationFrame(this.raf);
    this.pixelObserver?.disconnect();
    this.gl.onContextLost = null;
    this.gl.onContextRestored = null;
    this.gl.disposeCrtPass();
    this.canvas.hidden = true;
    this.screen.hidden = false;
  }

  handleContextLost() {
    if (this.r.handler !== this) return;
    this.contextLostState = this.r.state;
    if (this.contextLostState === 'Running') this.advanceClock();
    this.lastTimestamp = null;
    cancelAnimationFrame(this.raf);
    this.contextError = 'WebGL context lost';
    this.r.setState('Error', this.contextError);
  }

  handleContextRestored(error) {
    if (this.r.handler !== this) return;
    if (error) {
      this.contextError = error.message ?? String(error);
      this.r.setState('Error', this.contextError);
      return;
    }
    this.contextError = null;
    this.drawAt(this.offsetSec);
    if (this.contextLostState === 'Running') {
      this.lastTimestamp = performance.now();
      this.r.setState('Running');
      this.startLoop();
    } else {
      this.r.setState('Paused');
    }
    this.contextLostState = null;
  }

  status() {
    const info = this.canvasInfo ?? this.r.env.pixelCanvas.info;
    const scale = this.params?.resolutionScale ?? SCENE.defaults.resolutionScale;
    return {
      material: this.params.material,
      background: this.params.background,
      time: this.sceneTime(),
      width: this.gl.supported ? this.canvas.width : Math.max(1, Math.floor((info.width || 0) * scale)),
      height: this.gl.supported ? this.canvas.height : Math.max(1, Math.floor((info.height || 0) * scale)),
      cssWidth: info.cssWidth,
      cssHeight: info.cssHeight,
      dpr: info.dpr,
      exact: info.exact,
      renderer: this.gl.rendererName(),
      frame: this.stats.summary(),
      unsupported: this.gl.supported ? undefined : 'WebGL2 が利用できません',
      contextError: this.contextError,
    };
  }

  async snapshot(t, width, height, params) {
    return this.gl.snapshot(t, width, height, params);
  }
}
