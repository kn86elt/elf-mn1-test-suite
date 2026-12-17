// AudioTestPlayer: 2ch PCM playback with one gain stage and safe stopping.
//
// Graph: AudioBufferSourceNode -> ChannelSplitter(2) -> ChannelMerger(2) -> GainNode -> destination
// The splitter/merger pair pins L->0 and R->1 explicitly (discrete, no up/down-mix).
// Nothing plays until the user starts a test; the context is resumed from that gesture.

import { parseWav } from './wav.js';

const STOP_RAMP_SEC = 0.03;

export class AudioTestPlayer {
  constructor({ fetchImpl = (u) => fetch(u) } = {}) {
    this.fetch = fetchImpl;
    this.ctx = null;
    this.cache = new Map(); // url -> AudioBuffer
    this.voice = null; // { source, gain, nodes, startTime, duration, onended }
    this.buffer = null;
    this.analysis = null;
  }

  /** Must be called from a user gesture (click/keydown) the first time. */
  async ensureContext() {
    if (!this.ctx) {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) throw new Error('Web Audio API is not available');
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      const dest = this.ctx.destination;
      if (dest.maxChannelCount >= 2) {
        dest.channelCount = 2;
        dest.channelCountMode = 'explicit';
        dest.channelInterpretation = 'discrete';
      }
      const splitter = this.ctx.createChannelSplitter(2);
      const left = this.ctx.createAnalyser();
      const right = this.ctx.createAnalyser();
      const sink = this.ctx.createMediaStreamDestination();
      for (const analyser of [left, right]) {
        analyser.fftSize = 8192;
        analyser.smoothingTimeConstant = 0.6;
        analyser.minDecibels = -110;
        analyser.maxDecibels = -10;
      }
      splitter.connect(left, 0);
      splitter.connect(right, 1);
      left.connect(sink);
      right.connect(sink);
      // The private stream destination keeps the analysis branch pulled without
      // sending a second signal to the speakers or changing the output route.
      this.analysis = { splitter, left, right, sink, sampleRate: this.ctx.sampleRate };
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
    return this.ctx;
  }

  info() {
    const c = this.ctx;
    if (!c) return { state: 'not-started' };
    return {
      state: c.state,
      sampleRate: c.sampleRate,
      baseLatency: c.baseLatency ?? null,
      outputLatency: c.outputLatency ?? null,
      destinationChannels: c.destination.channelCount,
      maxChannelCount: c.destination.maxChannelCount,
    };
  }

  analysers() {
    const { left, right, sampleRate } = this.analysis ?? {};
    return left && right ? { left, right, sampleRate } : null;
  }

  currentBuffer() {
    return this.buffer;
  }

  async load(url) {
    if (this.cache.has(url)) return this.cache.get(url);
    const res = await this.fetch(url);
    if (!res.ok) throw new Error(`failed to load ${url}: HTTP ${res.status}`);
    const wav = parseWav(await res.arrayBuffer());
    if (wav.channels.length !== 2) throw new Error(`${url}: expected 2 channels`);
    const ctx = await this.ensureContext();
    const buf = ctx.createBuffer(2, wav.frames, wav.sampleRate);
    buf.copyToChannel(wav.channels[0], 0);
    buf.copyToChannel(wav.channels[1], 1);
    this.cache.set(url, buf);
    return buf;
  }

  /**
   * Play a buffer once (no looping). Stops the previous voice first.
   * @returns {{startTime:number, duration:number}}
   */
  play(buffer, { when = 0, onended, loop = false, route = 'L+R' } = {}) {
    this.stopNow();
    this.buffer = buffer;
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    const split = ctx.createChannelSplitter(2);
    const merge = ctx.createChannelMerger(2);
    const gain = ctx.createGain();
    source.connect(split);
    if (route !== 'R') split.connect(merge, 0, 0);
    if (route !== 'L') split.connect(merge, 1, 1);
    merge.connect(gain);
    gain.connect(ctx.destination);
    gain.connect(this.analysis.splitter);
    const startTime = Math.max(ctx.currentTime, when);
    if (loop) {
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(1, startTime + STOP_RAMP_SEC);
    } else gain.gain.setValueAtTime(1, startTime);
    const voice = { source, gain, nodes: [source, split, merge, gain], startTime, duration: buffer.duration, onended };
    source.onended = () => {
      if (this.voice === voice) {
        this.voice = null;
        voice.nodes.forEach((n) => n.disconnect());
        onended?.();
      }
    };
    source.start(startTime);
    this.voice = voice;
    return { startTime, duration: buffer.duration };
  }

  loop(buffer, route) {
    return this.play(buffer, { loop: true, route });
  }

  /** Elapsed seconds of the current voice, or null. */
  position() {
    if (!this.voice) return null;
    return Math.max(0, this.ctx.currentTime - this.voice.startTime);
  }

  get playing() {
    return this.voice !== null;
  }

  /** Short ramp to silence, then stop. Resolves when the voice is released. */
  stop() {
    const v = this.voice;
    if (!v) return this.stoppingPromise ?? Promise.resolve();
    this.voice = null;
    const t = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.linearRampToValueAtTime(0, t + STOP_RAMP_SEC);
    try { v.source.stop(t + STOP_RAMP_SEC + 0.005); } catch { /* not started */ }
    const done = new Promise((resolve) => {
      setTimeout(() => { v.nodes.forEach((n) => n.disconnect()); resolve(); }, (STOP_RAMP_SEC + 0.02) * 1000);
    });
    this.stoppingPromise = done;
    done.then(() => { if (this.stoppingPromise === done) this.stoppingPromise = null; });
    return done;
  }

  /** Immediate stop without waiting (used before starting a new voice). */
  stopNow() {
    const v = this.voice;
    if (!v) return;
    this.voice = null;
    try { v.source.stop(); } catch { /* ignore */ }
    v.nodes.forEach((n) => n.disconnect());
  }

  /** Release buffers when leaving a test. */
  async release() {
    await this.stop();
    this.cache.clear();
    this.buffer = null;
  }

  /** Map an AudioContext time to performance.now() milliseconds, when the browser exposes it. */
  contextTimeToPerformance(t) {
    const ts = this.ctx?.getOutputTimestamp?.();
    if (!ts || !ts.performanceTime) return null;
    return ts.performanceTime + (t - ts.contextTime) * 1000;
  }
}

const ROUTE_LABEL = { L: 'Lのみ', R: 'Rのみ', LR: 'L=R（同相）', 'L-R': 'L=−R（逆相）' };

/** Human-readable label for a region of shared/fixtures/audio.json. */
export function regionLabel(r) {
  if (r.type === 'gap' || r.type === 'silence') return '（無音）';
  const parts = [];
  if (r.type === 'tone') parts.push(r.clip ? `${r.freq} Hz クリップ波形` : `${r.freq} Hz`);
  if (r.type === 'sweep') parts.push(`スイープ ${r.f0}→${r.f1} Hz`);
  if (r.type === 'noise') parts.push(r.color === 'pink' ? 'ピンクノイズ' : '帯域ノイズ');
  if (r.type === 'burst') parts.push(`バースト ${r.freq} Hz`);
  if (r.route === 'pan') {
    parts.push(r.pan === 0 ? 'パン C' : `パン ${r.pan < 0 ? 'L' : 'R'}${Math.abs(r.pan) === 1 ? '' : ' ' + Math.abs(r.pan)}`);
  } else if (r.route) {
    parts.push(ROUTE_LABEL[r.route] ?? r.route);
  }
  if (r.peakDbfs !== undefined) parts.push(`${r.peakDbfs} dBFS`);
  return parts.join(' / ');
}

/** Region active at a given elapsed time (seconds). */
export function regionAt(regions, sec, sampleRate = 48000) {
  const n = sec * sampleRate;
  return regions.find((r) => n >= r.start && n < r.end) ?? null;
}

const REGION_TEXT_HOLD_MS = 700;

/** Keep short audio events readable even when the display frame skips their whole region. */
export function playbackRegionText(regions, sec, previousSec, previousEvent, nowMs) {
  if (!Number.isFinite(sec)) return { text: null, event: previousEvent };
  const current = regionAt(regions, sec);
  const isSignal = (region) => region && region.type !== 'gap' && region.type !== 'silence';
  const currentFrames = sec * 48000;
  const previousFrames = Number.isFinite(previousSec) ? previousSec * 48000 : -1;
  let crossed = null;
  if (currentFrames >= previousFrames) {
    for (const region of regions) {
      if (isSignal(region) && region.start > previousFrames && region.start <= currentFrames) crossed = region;
    }
  }

  const eventRegion = isSignal(current) ? current : crossed;
  const eventDurationMs = eventRegion ? ((eventRegion.end - eventRegion.start) / 48000) * 1000 : 0;
  const shortEvent = !!eventRegion && eventDurationMs < REGION_TEXT_HOLD_MS;
  const event = eventRegion
    ? { label: regionLabel(eventRegion), short: shortEvent, until: nowMs + (shortEvent ? REGION_TEXT_HOLD_MS : 0) }
    : previousEvent;
  const held = event && nowMs < event.until;
  const text = isSignal(current)
    ? event?.short ? `直近: ${regionLabel(current)}` : regionLabel(current)
    : held
      ? `直近: ${event.label}`
      : current
        ? regionLabel(current)
        : null;
  return { text, event: held ? event : null };
}
