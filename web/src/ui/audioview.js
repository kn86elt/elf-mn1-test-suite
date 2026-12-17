import { BANDS, PeakHold, bandLevels, blocks, correlation, dbfs, levels } from '../audio/analysis.js';
import { playbackRegionText, regionLabel } from '../audio/player.js';
import {
  LIGHT_SCALE, RACK_SIZES, SCOPE_PHOSPHOR, TUBE_RECTS, VFD_PALETTE, VFD_RED, automaticScopeMode, chooseRackLayout, chooseWaveTriggerChannel,
  findAutoTrigger, findLatestBurstCapture, loadVfdLook, mixHex, meterLitCount, meterPeakIndex,
  meterSegmentCount, rectsOutside, tubeBands, tubeWindows, waveDivisionLabel, waveRangeDb, waveSampleAt, waveTimeAxis, waveWindowSamples,
} from './vfd.js';
import { FrontPanel, GLOW_MARGIN, VfdTube, drawTubeFront, roundedPath } from './vfdtube.js';
import { VectorScope } from './vectorscope.js';
import { Clock } from '../core/signals.js';

/** Top left corner of the scope's housing on the rack (200 x 250); its screen is 10 units inside. */
const SCOPE_POSITIONS = Object.freeze({
  landscape: Object.freeze({ x: 470, y: 61 }), portrait: Object.freeze({ x: 60, y: 372 }),
});
const SCOPE_SCREEN = Object.freeze({ x: 10, y: 10, width: 180, height: 230 });

const PLAYHEAD_DARK_MIN_WIDTH = 8;

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function formatTime(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  const minutes = Math.floor(sec / 60);
  const seconds = (sec % 60).toFixed(1).padStart(4, '0');
  return `${minutes}:${seconds}`;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function audioBufferPeak(buffer) {
  let peak = 0;
  for (let channel = 0; channel < Math.min(2, buffer.numberOfChannels); channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  }
  return peak;
}

export class AudioView {
  constructor({ root, player, getSnapshot, audioRegions, audioDuration }) {
    this.root = root;
    this.player = player;
    this.signalSource = player;
    this.getSnapshot = getSnapshot;
    this.audioRegions = audioRegions;
    this.audioDuration = audioDuration;
    this.raf = 0;
    this.test = null;
    this.asset = null;
    this.duration = 0;
    this.regions = [];
    this.segmentElements = [];
    this.segmentWidths = []; // CSS px
    this.trackWidth = 0;
    this.lastTime = 0;
    this.lastPosition = null;
    this.lastRegionEvent = null;
    this.lastSpectrumTime = 0;
    this.analysers = null;
    this.leftSamples = null;
    this.rightSamples = null;
    this.leftBins = null;
    this.rightBins = null;
    this.leftMeterPeak = new PeakHold();
    this.rightMeterPeak = new PeakHold();
    this.normalizationPeak = new PeakHold(-60);
    this.leftBandPeaks = [];
    this.rightBandPeaks = [];
    this.leftBands = new Float32Array(BANDS.length).fill(-180);
    this.rightBands = new Float32Array(BANDS.length).fill(-180);
    this.currentLeft = null;
    this.currentRight = null;
    this.bandTable = BANDS;
    this.orientation = null;
    this.correlationValue = null;
    this.vectorscope = null;
    this.look = loadVfdLook();
    this.tube = new VfdTube();
    this.frontPanel = new FrontPanel();
    this.scopeMode = 'wave';
    this.waveRangeCache = new Map();
    this.waveRangeDb = -18;
    this.waveDivisionMs = 1;
    this.waveWindow = 0;
    this.waveStart = 0;
    this.waveLeftSamples = null;
    this.waveRightSamples = null;
    this.burstWave = null;
    this.lastBurstAbsoluteSample = null;
    this.wasPlaying = false;

    this.headline = element('div', 'audio-headline');
    this.time = element('div', 'audio-time');
    this.summary = element('header', 'audio-summary');
    this.summary.append(this.headline, this.time);
    this.track = element('div', 'audio-track');
    this.playhead = element('span', 'audio-playhead');
    this.track.append(this.playhead);
    this.axis = element('div', 'audio-timeline');
    this.axisTitle = element('div', 'audio-axis-title', '区間');
    this.scale = element('div', 'audio-axis-scale');
    this.axis.append(this.axisTitle, this.track, this.scale);
    this.heading = element('div', 'audio-heading');
    this.heading.append(this.summary, this.axis);
    this.rack = element('div', 'audio-rack'); // empty: the canvas covers the whole area and draws the rack here
    this.canvas = element('canvas', 'audio-canvas');
    this.canvas.setAttribute('aria-label', 'L・R の蛍光表示管風レベルメーターとスペクトル、ベクタースキャン位相スコープ');
    this.canvas.title = 'クリックで PHASE / WAVE を切り替え';
    this.ctx = this.canvas.getContext('2d');
    // Only for the light drawing: everything that stands still, over the canvas and painted once.
    this.still = element('canvas', 'audio-still');
    this.still.setAttribute('aria-hidden', 'true');
    this.still.hidden = true;
    this.stillKey = null;
    this.canvas.addEventListener('click', (event) => {
      if (this.scopeContainsPoint(event.clientX, event.clientY)) {
        this.scopeMode = this.scopeMode === 'phase' ? 'wave' : 'phase';
      }
    });
    this.canvas.addEventListener('pointermove', (event) => {
      this.canvas.style.cursor = this.scopeContainsPoint(event.clientX, event.clientY) ? 'pointer' : '';
    });
    this.canvas.addEventListener('pointerleave', () => { this.canvas.style.cursor = ''; });
    this.root.replaceChildren(this.canvas, this.still, this.heading, this.rack);
    this.root.hidden = true;
    this.draw = this.draw.bind(this);
  }

  start(test) {
    this.stop();
    this.test = test;
    this.root.hidden = false;
    this.lastTime = 0;
    this.lastPosition = null;
    this.lastRegionEvent = null;
    this.lastSpectrumTime = 0;
    this.leftMeterPeak = new PeakHold();
    this.rightMeterPeak = new PeakHold();
    this.normalizationPeak = new PeakHold(-60);
    this.orientation = null;
    this.correlationValue = null;
    this.wasPlaying = false;
    this.burstWave = null;
    this.lastBurstAbsoluteSample = null;
    this.setLook(loadVfdLook());
    this.vectorscope = new VectorScope({ force2d: new URLSearchParams(location.search).has('novectorgl') });
    this.raf = requestAnimationFrame(this.draw);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.vectorscope?.destroy();
    this.vectorscope = null;
    this.tube.release();
    this.frontPanel.release();
    this.releaseStill();
    this.test = null;
    this.asset = null;
    this.duration = 0;
    this.regions = [];
    this.segmentElements = [];
    this.lastPosition = null;
    this.lastRegionEvent = null;
    this.wasPlaying = false;
    this.burstWave = null;
    this.lastBurstAbsoluteSample = null;
    this.analysers = null;
    this.leftSamples = null;
    this.rightSamples = null;
    this.leftBins = null;
    this.rightBins = null;
    this.root.hidden = true;
  }

  /** { color, texture, panel, light }; works at any time, also while a test plays. */
  setLook(look) {
    this.look = look;
    const colors = VFD_PALETTE[look.color];
    this.root.style.setProperty('--vfd-lit', colors.lit);
    this.root.style.setProperty('--vfd-ghost', colors.ghost);
    this.root.style.setProperty('--vfd-legend', colors.legend);
    this.root.style.setProperty('--vfd-region', mixHex(colors.ghost, colors.legend, 0.45));
    this.root.style.setProperty('--vfd-glow', `${colors.lit}59`); // 35% opacity
    this.root.style.setProperty('--vfd-red', VFD_RED.lit);
    this.root.style.setProperty('--vfd-red-ghost', VFD_RED.ghost);
    this.root.classList.toggle('has-panel', look.panel);
  }

  setOrientation(orientation) {
    if (orientation === this.orientation) return;
    this.orientation = orientation;
    this.bandTable = tubeBands(orientation);
    this.leftBands = new Float32Array(this.bandTable.length).fill(-180);
    this.rightBands = new Float32Array(this.bandTable.length).fill(-180);
    this.leftBandPeaks = Array.from({ length: this.bandTable.length }, () => new PeakHold());
    this.rightBandPeaks = Array.from({ length: this.bandTable.length }, () => new PeakHold());
    this.lastSpectrumTime = 0;
  }

  ensureBuffers(analysers) {
    if (this.analysers?.left === analysers.left && this.analysers?.right === analysers.right) return;
    this.analysers = analysers;
    this.leftSamples = new Float32Array(analysers.left.fftSize);
    this.rightSamples = new Float32Array(analysers.right.fftSize);
    this.leftBins = new Float32Array(analysers.left.frequencyBinCount);
    this.rightBins = new Float32Array(analysers.right.frequencyBinCount);
  }

  /** Where the rack stands on the canvas, in device pixels. */
  rackLayout() {
    const dpr = window.devicePixelRatio || 1;
    const area = this.root.getBoundingClientRect(); // it has no border
    const slot = this.rack.getBoundingClientRect();
    const layout = chooseRackLayout(slot.width * dpr, slot.height * dpr);
    return {
      dpr, area, orientation: layout.orientation, scale: layout.scale,
      x: Math.round((slot.left - area.left) * dpr + layout.x), y: Math.round((slot.top - area.top) * dpr + layout.y),
    };
  }

  scopeContainsPoint(clientX, clientY) {
    const { dpr, area, orientation, scale, x, y } = this.rackLayout();
    if (!scale) return false;
    const scope = SCOPE_POSITIONS[orientation];
    const px = ((clientX - area.left) * dpr - x) / scale - scope.x;
    const py = ((clientY - area.top) * dpr - y) / scale - scope.y;
    return px >= 0 && px <= 200 && py >= 0 && py <= 250;
  }

  setTimeline(asset, duration) {
    const changedAsset = asset !== this.asset;
    this.asset = asset;
    this.duration = duration;
    this.lastPosition = null;
    this.lastRegionEvent = null;
    const id = asset.replace(/^audio\//, '').replace(/\.wav$/, '');
    const regions = this.audioRegions(id).slice();
    this.regions = regions;
    if (changedAsset) {
      this.scopeMode = automaticScopeMode(regions);
      this.burstWave = null;
      this.lastBurstAbsoluteSample = null;
      this.waveRangeDb = this.waveRangeCache.get(asset) ?? -18;
    }
    this.segmentElements = [];
    const totalFrames = duration * 48000;
    if (regions.length && regions[regions.length - 1].end < totalFrames) {
      regions.push({ type: 'gap', start: regions[regions.length - 1].end, end: totalFrames });
    }
    this.track.replaceChildren(this.playhead);
    for (let i = 0; i < regions.length; i++) {
      const region = regions[i];
      const segment = element('span', 'audio-region');
      segment.dataset.index = String(i);
      segment.style.left = `${(region.start / totalFrames) * 100}%`;
      segment.style.width = `${((region.end - region.start) / totalFrames) * 100}%`;
      segment.classList.toggle('silence', region.type === 'gap' || region.type === 'silence');
      segment.title = regionLabel(region);
      this.track.insertBefore(segment, this.playhead);
      this.segmentElements.push(segment);
    }
    this.fitRegionLabels();
    this.scale.replaceChildren(...[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
      const tick = element('span', 'audio-axis-tick', formatTime(duration * fraction));
      tick.style.left = `${fraction * 100}%`;
      tick.classList.toggle('start', fraction === 0);
      tick.classList.toggle('end', fraction === 1);
      return tick;
    }));
  }

  /** Names only the regions that are wide enough; the front panel and the window size change the width. */
  fitRegionLabels() {
    this.trackWidth = this.track.clientWidth;
    this.segmentWidths = this.regions.map((region) => this.trackWidth * (region.end - region.start) / (this.duration * 48000));
    this.segmentElements.forEach((segment, i) => {
      const label = regionLabel(this.regions[i]);
      segment.replaceChildren(...(this.segmentWidths[i] >= label.length * 7 + 10 ? [element('span', 'audio-region-label', label)] : []));
    });
  }

  prepareScopeWave(positionSeconds) {
    const playing = !!this.signalSource.playing && Number.isFinite(positionSeconds);
    if (this.wasPlaying && !playing) {
      this.burstWave = null;
      this.lastBurstAbsoluteSample = null;
    }
    this.wasPlaying = playing;

    if (playing && this.asset && !this.waveRangeCache.has(this.asset)) {
      const buffer = this.signalSource.currentBuffer?.();
      if (buffer) this.waveRangeCache.set(this.asset, waveRangeDb(audioBufferPeak(buffer)));
    }
    this.waveRangeDb = this.waveRangeCache.get(this.asset) ?? -18;

    const axis = waveTimeAxis(this.regions, playing ? positionSeconds : null);
    this.waveDivisionMs = axis.division;
    const sampleRate = this.analysers?.sampleRate ?? 48000;
    this.waveWindow = waveWindowSamples(this.waveDivisionMs, sampleRate);
    this.waveStart = 0;
    this.waveLeftSamples = this.leftSamples;
    this.waveRightSamples = this.rightSamples;
    if (this.scopeMode !== 'wave') return;

    const left = this.leftSamples;
    const right = this.rightSamples;
    const count = Math.min(left?.length ?? 0, right?.length ?? 0);
    if (axis.region?.type === 'burst') {
      if (playing && Number.isFinite(positionSeconds) && count > this.waveWindow) {
        const channel = chooseWaveTriggerChannel(left, right, this.waveWindow);
        const source = channel === 0 ? left : right;
        const samplesPerDivision = Math.round(this.waveDivisionMs * sampleRate / 1000);
        const capture = findLatestBurstCapture(source, this.waveWindow, samplesPerDivision);
        if (capture) {
          const absoluteSample = Math.round(positionSeconds * sampleRate) - (count - 1 - capture.onset);
          if (this.lastBurstAbsoluteSample === null || absoluteSample > this.lastBurstAbsoluteSample + 96) {
            const heldLeft = new Float32Array(this.waveWindow + 1);
            const heldRight = new Float32Array(this.waveWindow + 1);
            for (let i = 0; i <= this.waveWindow; i++) {
              heldLeft[i] = waveSampleAt(left, capture.start + i);
              heldRight[i] = waveSampleAt(right, capture.start + i);
            }
            this.burstWave = { left: heldLeft, right: heldRight };
            this.lastBurstAbsoluteSample = absoluteSample;
          }
        }
      }
      if (this.burstWave) {
        this.waveLeftSamples = this.burstWave.left;
        this.waveRightSamples = this.burstWave.right;
      } else {
        this.waveLeftSamples = null;
        this.waveRightSamples = null;
      }
      return;
    }

    this.burstWave = null;
    this.lastBurstAbsoluteSample = null;
    if (!count || this.waveWindow >= count) {
      this.waveLeftSamples = null;
      this.waveRightSamples = null;
      return;
    }
    const channel = chooseWaveTriggerChannel(left, right, this.waveWindow);
    const source = channel === 0 ? left : right;
    this.waveStart = findAutoTrigger(source, this.waveWindow) ?? (count - this.waveWindow);
  }

  updateSummary(state, status, now) {
    if (this.signalDisplay) {
      const { asset, name, message, elapsed, date, region } = this.signalDisplay();
      this.asset = asset; // the key of the wave range
      this.headline.textContent = name;
      this.time.textContent = message;
      this.axisTitle.textContent = '';
      this.axisTitle.hidden = true;
      this.track.hidden = this.scale.hidden = true;
      if (!this.signalClocks) {
        this.signalClocks = element('div', 'signal-clocks');
        this.signalValues = ['経過', '現在'].map((label) => {
          const col = element('div', 'signal-clock'), value = element('strong', '');
          col.append(element('span', '', label), value);
          this.signalClocks.append(col);
          return value;
        });
        this.axis.append(this.signalClocks);
      }
      this.signalClocks.hidden = false;
      [Clock(elapsed), date].forEach((text, i) => {
        if (this.signalValues[i].textContent !== text) this.signalValues[i].textContent = text;
      });
      this.regions = [region];
      return;
    }
    if (this.axisTitle) this.axisTitle.textContent = '区間';
    if (this.axisTitle) this.axisTitle.hidden = false;
    if (this.scale) this.track.hidden = this.scale.hidden = false;
    if (this.signalClocks) this.signalClocks.hidden = true;
    const running = state === 'Running';
    if (running) {
      const display = playbackRegionText(this.regions, status.position, this.lastPosition, this.lastRegionEvent, now);
      this.headline.textContent = display.text ?? status.region ?? '再生中';
      this.lastRegionEvent = display.event;
      this.lastPosition = Number.isFinite(status.position) ? status.position : null;
    } else {
      if (status.lastResult === 'ended') this.headline.textContent = '再生終了';
      else this.headline.textContent = '停止中（無音）';
      this.lastRegionEvent = null;
      this.lastPosition = Number.isFinite(status.position) ? status.position : null;
    }
    const position = running ? status.position : 0;
    const duration = status.duration || this.duration;
    this.time.textContent = `${this.test.id} ・ ${formatTime(position)} / ${formatTime(duration)}`;
    this.playhead.style.left = `${clamp((position ?? 0) / (duration || 1), 0, 1) * 100}%`;
    const active = running ? status.region : null;
    const positionFrames = running && Number.isFinite(status.position) ? status.position * 48000 : -1;
    const activeIndex = active
      ? this.regions.findIndex((region) => positionFrames >= region.start && positionFrames < region.end)
      : -1;
    for (let i = 0; i < this.segmentElements.length; i++) {
      const segment = this.segmentElements[i];
      segment.classList.toggle('active', i === activeIndex);
    }
    // Black on a lit region; a region too narrow to surround the line keeps the lit line.
    this.playhead.classList.toggle('on-lit', this.segmentWidths[activeIndex] >= PLAYHEAD_DARK_MIN_WIDTH);
  }

  draw(now) {
    if (!this.test) return;
    const snapshot = this.getSnapshot();
    const status = snapshot.status ?? {};
    if (status.asset) {
      const regions = this.audioRegions(status.asset.replace(/^audio\//, '').replace(/\.wav$/, ''));
      const duration = status.duration || this.audioDuration(status.asset) || (regions[regions.length - 1]?.end ?? 48000) / 48000;
      if (status.asset !== this.asset || Math.abs(duration - this.duration) > 0.001) this.setTimeline(status.asset, duration);
    }
    if (this.track.clientWidth !== this.trackWidth) this.fitRegionLabels();
    this.updateSummary(snapshot.state, status, now);

    this.setOrientation(this.rackLayout().orientation);
    const analyserSet = this.signalSource.analysers();
    const dt = this.lastTime ? Math.max(0, (now - this.lastTime) / 1000) : 0;
    let left = null, right = null;
    if (analyserSet) {
      this.ensureBuffers(analyserSet);
      analyserSet.left.getFloatTimeDomainData(this.leftSamples);
      analyserSet.right.getFloatTimeDomainData(this.rightSamples);
      left = levels(this.leftSamples);
      right = levels(this.rightSamples);
      this.currentLeft = left;
      this.currentRight = right;
      this.leftMeterPeak.update(left.peakDb, dt);
      this.rightMeterPeak.update(right.peakDb, dt);
      let samplePeak = 0;
      const start = Math.max(0, this.leftSamples.length - 2048);
      for (let i = start; i < this.leftSamples.length; i++) {
        samplePeak = Math.max(samplePeak, Math.abs(this.leftSamples[i]), Math.abs(this.rightSamples[i]));
      }
      this.normalizationPeak.update(dbfs(samplePeak), dt);
      this.correlationValue = correlation(this.leftSamples, this.rightSamples);

      if (now - this.lastSpectrumTime >= 60) {
        analyserSet.left.getFloatFrequencyData(this.leftBins);
        analyserSet.right.getFloatFrequencyData(this.rightBins);
        const leftBands = bandLevels(this.leftBins, analyserSet.sampleRate, analyserSet.left.fftSize, this.bandTable);
        const rightBands = bandLevels(this.rightBins, analyserSet.sampleRate, analyserSet.right.fftSize, this.bandTable);
        const spectrumDt = this.lastSpectrumTime ? Math.max(0, (now - this.lastSpectrumTime) / 1000) : 0;
        for (let i = 0; i < this.bandTable.length; i++) {
          this.leftBands[i] = leftBands[i];
          this.rightBands[i] = rightBands[i];
          this.leftBandPeaks[i].update(leftBands[i], spectrumDt);
          this.rightBandPeaks[i].update(rightBands[i], spectrumDt);
        }
        this.lastSpectrumTime = now;
      }
    } else {
      this.leftMeterPeak.update(-180, dt);
      this.rightMeterPeak.update(-180, dt);
      this.normalizationPeak.update(-180, dt);
      this.correlationValue = null;
      this.currentLeft = null;
      this.currentRight = null;
      this.leftSamples = null;
      this.rightSamples = null;
      this.leftBands.fill(-180);
      this.rightBands.fill(-180);
      for (const peak of [...this.leftBandPeaks, ...this.rightBandPeaks]) peak.update(-180, dt);
    }
    this.prepareScopeWave(snapshot.state === 'Running' && Number.isFinite(status.position) ? status.position : null);
    this.lastTime = now;
    this.drawCanvas(now, this.tubeLevels());
    this.raf = requestAnimationFrame(this.draw);
  }

  /** What shines on the tube now; see isLit in vfdtube.js. */
  tubeLevels() {
    const count = meterSegmentCount(this.orientation);
    const meter = [[this.currentLeft, this.leftMeterPeak], [this.currentRight, this.rightMeterPeak]]
      .map(([level, peak]) => ({ lit: meterLitCount(level?.rmsDb ?? -180, count), peak: meterPeakIndex(peak.value, count) }));
    const bands = [[this.leftBands, this.leftBandPeaks], [this.rightBands, this.rightBandPeaks]].map(([values, peaks]) => ({
      lit: Array.from(values, (value) => blocks(value, -10, 3, 20)),
      peak: peaks.map(({ value }) => (value <= -70 ? null : Math.min(19, blocks(value, -10, 3, 20)))),
    }));
    return { meter, bands };
  }

  /**
   * Back to front: tube, light of the scope, front panel, grid of the scope. The tube and the scope are drawn
   * whole; the front panel hides what lies outside its windows. options go to VfdTube.draw (only for checks).
   */
  drawCanvas(now, tubeLevels, options) {
    const { dpr, area, orientation, scale, x, y } = this.rackLayout();
    const width = Math.round(area.width * dpr);
    const height = Math.round(area.height * dpr);
    if (!width || !height || !this.ctx) return;
    if (this.look.light) {
      this.drawLight(now, tubeLevels, { width, height, dpr, area, orientation, scale, x, y });
      return;
    }
    this.releaseStill();
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    if (!scale) return;
    const { color, texture, panel } = this.look;
    const tube = TUBE_RECTS[orientation];
    const scope = SCOPE_POSITIONS[orientation];
    const moveTo = (part) => ctx.setTransform(1, 0, 0, 1, x + part.x * scale, y + part.y * scale);

    moveTo(tube);
    if (texture) this.tube.draw(ctx, orientation, scale, color, tubeLevels, options);
    else this.tube.drawFlat(ctx, orientation, scale, color, tubeLevels);
    moveTo(scope);
    this.drawScopeLight(ctx, scale, now);
    if (panel) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.drawFrontPanel(ctx, { width, height, dpr, area, orientation, scale, x, y });
    } else this.frontPanel.release();
    moveTo(scope);
    this.drawScopeGrid(ctx, scale);
  }

  /**
   * For slow computers and large windows. The canvas covers only the rack, with at most LIGHT_SCALE pixels per rack
   * unit, and the browser enlarges it. Front panel, mesh, glass and grid lie on their own canvas in full sharpness
   * and are painted only when they change; the shine of the tube on the plate is left out.
   */
  drawLight(now, tubeLevels, place) {
    const { dpr, orientation, scale, x, y } = place;
    if (!scale) return;
    const { color, texture } = this.look;
    const tube = TUBE_RECTS[orientation], scope = SCOPE_POSITIONS[orientation], rack = RACK_SIZES[orientation];
    const s = Math.min(scale, LIGHT_SCALE);
    const width = Math.ceil(rack.width * s), height = Math.ceil(rack.height * s);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const enlarge = scale / s / dpr;
    const box = `left:${x / dpr}px;top:${y / dpr}px;right:auto;bottom:auto;width:${width * enlarge}px;height:${height * enlarge}px`;
    if (this.lightBox !== box) {
      this.lightBox = box;
      this.canvas.style.cssText = box;
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    ctx.setTransform(1, 0, 0, 1, tube.x * s, tube.y * s);
    if (texture) this.tube.draw(ctx, orientation, s, color, tubeLevels, { front: false });
    else this.tube.drawFlat(ctx, orientation, s, color, tubeLevels);
    ctx.setTransform(1, 0, 0, 1, scope.x * s, scope.y * s);
    this.drawScopeLight(ctx, s, now);
    this.paintStill(place);
  }

  paintStill({ width, height, dpr, area, orientation, scale, x, y }) {
    const { texture, panel } = this.look;
    const windows = panel ? this.panelWindows({ dpr, area, orientation, scale, x, y }) : [];
    const key = JSON.stringify([width, height, dpr, orientation, scale, x, y, texture, panel, windows]);
    if (key === this.stillKey) return;
    this.stillKey = key;
    this.still.hidden = false;
    this.still.width = width; // also clears it
    this.still.height = height;
    const ctx = this.still.getContext('2d');
    const tube = TUBE_RECTS[orientation], scope = SCOPE_POSITIONS[orientation];
    if (texture) {
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, x + tube.x * scale, y + tube.y * scale);
      ctx.beginPath();
      ctx.rect(0, 0, tube.width, tube.height);
      ctx.clip();
      drawTubeFront(ctx, orientation, scale);
      ctx.restore();
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, x + scope.x * scale, y + scope.y * scale);
      this.drawScopeGlass(ctx);
      ctx.restore();
    }
    if (panel) {
      ctx.drawImage(this.frontPanel.picture(width, height, dpr, windows, 1.2 * scale), 0, 0);
      this.frontPanel.release(); // it is on the canvas now
    }
    ctx.setTransform(1, 0, 0, 1, x + scope.x * scale, y + scope.y * scale);
    this.drawScopeGrid(ctx, scale);
  }

  /** Back to the normal drawing, or the end of the test. */
  releaseStill() {
    if (this.lightBox) {
      this.lightBox = null;
      this.canvas.style.cssText = '';
    }
    if (this.stillKey === null) return;
    this.stillKey = null;
    this.still.hidden = true;
    this.still.width = 0;
    this.still.height = 0;
  }

  /** Openings of the front panel: heading, tube and scope. */
  panelWindows({ dpr, area, orientation, scale, x, y }) {
    const tube = TUBE_RECTS[orientation];
    const scope = SCOPE_POSITIONS[orientation];
    const heading = this.heading.getBoundingClientRect();
    const onRack = (rect, radius) => ({
      x: x + rect.x * scale, y: y + rect.y * scale, width: rect.width * scale, height: rect.height * scale, radius: radius * scale,
    });
    return [
      {
        x: (heading.left - area.left) * dpr, y: (heading.top - area.top) * dpr,
        width: heading.width * dpr, height: heading.height * dpr, radius: 3 * scale,
      },
      ...tubeWindows(orientation).map((w) => onRack({ ...w, x: tube.x + w.x, y: tube.y + w.y }, 3)),
      onRack({ ...SCOPE_SCREEN, x: scope.x + SCOPE_SCREEN.x, y: scope.y + SCOPE_SCREEN.y }, 6),
    ];
  }

  drawFrontPanel(ctx, place) {
    const { width, height, dpr, orientation, scale, x, y } = place;
    const tube = TUBE_RECTS[orientation];
    const windows = this.panelWindows(place);
    ctx.drawImage(this.frontPanel.picture(width, height, dpr, windows, 1.2 * scale), 0, 0);
    if (!this.look.texture) return;
    // A faint shine of the tube on the plate, outside the windows.
    const left = x + tube.x * scale, top = y + tube.y * scale, margin = GLOW_MARGIN * scale;
    const glow = {
      left: Math.max(0, Math.floor(left - margin)), top: Math.max(0, Math.floor(top - margin)),
      right: Math.min(width, Math.ceil(left + tube.width * scale + margin)),
      bottom: Math.min(height, Math.ceil(top + tube.height * scale + margin)),
    };
    const holes = windows.map((w) => ({
      left: Math.round(w.x), top: Math.round(w.y), right: Math.round(w.x + w.width), bottom: Math.round(w.y + w.height),
    }));
    for (const part of rectsOutside(glow, holes)) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(part.left, part.top, part.right - part.left, part.bottom - part.top);
      ctx.clip();
      ctx.translate(left, top);
      this.tube.addGlow(ctx, scale, 0.10);
      ctx.restore();
    }
  }

  drawScopeLight(ctx, scale, now) {
    const { color, texture, panel, light } = this.look;
    const { x, y, width, height } = SCOPE_SCREEN;
    const source = this.vectorscope?.draw({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      pixelScale: scale,
      now,
      leftSamples: this.scopeMode === 'wave' ? this.waveLeftSamples : this.leftSamples,
      rightSamples: this.scopeMode === 'wave' ? this.waveRightSamples : this.rightSamples,
      normalizationDb: this.normalizationPeak.value,
      correlationValue: this.correlationValue,
      mode: this.scopeMode,
      waveDivision: waveDivisionLabel(this.waveDivisionMs),
      waveRangeDb: this.waveRangeDb,
      windowSamples: this.waveWindow,
      waveStart: this.waveStart,
      phosphor: SCOPE_PHOSPHOR[color],
    });
    ctx.save();
    ctx.scale(scale, scale);
    if (!panel) {
      ctx.fillStyle = '#16181a';
      roundedPath(ctx, 0, 0, 200, 250, 6);
      ctx.fill();
    }
    ctx.fillStyle = '#000';
    roundedPath(ctx, x, y, width, height, panel ? 6 : 4);
    ctx.fill();
    ctx.clip();
    if (source) ctx.drawImage(source, x, y, width, height);
    if (texture && !light) this.drawScopeGlass(ctx);
    ctx.restore();
  }

  /** The reflection on the glass of the scope; it never changes. */
  drawScopeGlass(ctx) {
    const { x, y, width, height } = SCOPE_SCREEN;
    const shine = ctx.createLinearGradient(10, 10, 150, 200);
    shine.addColorStop(0, 'rgba(255,255,255,.07)');
    shine.addColorStop(0.4, 'rgba(255,255,255,.015)');
    shine.addColorStop(0.41, 'rgba(255,255,255,0)');
    ctx.fillStyle = shine;
    roundedPath(ctx, x, y, width, height, this.look.panel ? 6 : 4);
    ctx.fill();
  }

  drawScopeGrid(ctx, scale) {
    ctx.save();
    ctx.scale(scale, scale);
    const snap = (value) => (Math.round(value * scale) + 0.5) / scale;
    ctx.strokeStyle = 'rgba(150, 150, 146, 0.24)';
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      const gridX = snap(20 + i * 20);
      const gridY = snap(24 + i * 20);
      ctx.moveTo(gridX, 24);
      ctx.lineTo(gridX, 184);
      ctx.moveTo(20, gridY);
      ctx.lineTo(180, gridY);
    }
    ctx.stroke();
    ctx.restore();
  }
}
