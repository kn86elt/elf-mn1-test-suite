import { BANDS, HALF_OCTAVE_BANDS, PeakHold, bandLevels, blocks, correlation, dbfs, levels } from '../audio/analysis.js';
import { playbackRegionText, regionLabel } from '../audio/player.js';
import {
  RACK_SIZES, VFD_PALETTE, VFD_RED, automaticScopeMode, chooseRackLayout, chooseWaveTriggerChannel,
  findAutoTrigger, findLatestBurstCapture, loadVfdColor, meterLitCount, meterPeakIndex, meterRedStart,
  meterSegmentCount, waveDivisionLabel, waveRangeDb, waveSampleAt, waveTimeAxis, waveWindowSamples,
} from './vfd.js';
import { VectorScope } from './vectorscope.js';

const RACKS = Object.freeze({
  landscape: Object.freeze({ ...RACK_SIZES.landscape, panel: Object.freeze({ x: 10, y: 10, width: 450 }), scope: Object.freeze({ x: 470, y: 61 }) }),
  portrait: Object.freeze({ ...RACK_SIZES.portrait, panel: Object.freeze({ x: 10, y: 10, width: 300 }), scope: Object.freeze({ x: 60, y: 372 }) }),
});
const LEVEL_MARKS = Object.freeze({
  landscape: [-60, -40, -30, -20, -10, -6, -3, 0],
  portrait: [-60, -40, -20, -10, -6, 0],
});
const BAND_LABEL_INDICES = Object.freeze({
  landscape: [2, 5, 8, 11, 14, 17, 20, 23, 26, 29],
  portrait: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19],
});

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

function roundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, width, height, radius);
  else {
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
  }
  ctx.closePath();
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
    this.getSnapshot = getSnapshot;
    this.audioRegions = audioRegions;
    this.audioDuration = audioDuration;
    this.raf = 0;
    this.test = null;
    this.asset = null;
    this.duration = 0;
    this.regions = [];
    this.segmentElements = [];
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
    this.colorName = null;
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
    this.canvas = element('canvas', 'audio-canvas');
    this.canvas.setAttribute('aria-label', 'L・R の蛍光表示管風レベルメーターとスペクトル、ベクタースキャン位相スコープ');
    this.canvas.title = 'クリックで PHASE / WAVE を切り替え';
    this.ctx = this.canvas.getContext('2d');
    this.canvas.addEventListener('click', (event) => {
      if (this.scopeContainsPoint(event.clientX, event.clientY)) {
        this.scopeMode = this.scopeMode === 'phase' ? 'wave' : 'phase';
      }
    });
    this.canvas.addEventListener('pointermove', (event) => {
      this.canvas.style.cursor = this.scopeContainsPoint(event.clientX, event.clientY) ? 'pointer' : '';
    });
    this.canvas.addEventListener('pointerleave', () => { this.canvas.style.cursor = ''; });
    this.root.replaceChildren(this.summary, this.axis, this.canvas);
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
    this.vectorscope = new VectorScope({ force2d: new URLSearchParams(location.search).has('novectorgl') });
    this.raf = requestAnimationFrame(this.draw);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.vectorscope?.destroy();
    this.vectorscope = null;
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

  syncPalette() {
    const colorName = loadVfdColor();
    const colors = VFD_PALETTE[colorName];
    this.root.style.setProperty('--vfd-lit', colors.lit);
    this.root.style.setProperty('--vfd-ghost', colors.ghost);
    this.root.style.setProperty('--vfd-legend', colors.legend);
    this.root.style.setProperty('--vfd-red', VFD_RED.lit);
    this.root.style.setProperty('--vfd-red-ghost', VFD_RED.ghost);
    this.colorName = colorName;
    return {
      ...colors,
      redLit: this.root.style.getPropertyValue('--vfd-red'),
      redGhost: this.root.style.getPropertyValue('--vfd-red-ghost'),
    };
  }

  setOrientation(orientation) {
    if (orientation === this.orientation) return;
    this.orientation = orientation;
    this.bandTable = orientation === 'portrait' ? HALF_OCTAVE_BANDS : BANDS;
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

  scopeContainsPoint(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const layout = chooseRackLayout(rect.width, rect.height);
    if (!layout.scale) return false;
    const scope = RACKS[layout.orientation].scope;
    const left = layout.x + scope.x * layout.scale;
    const top = layout.y + scope.y * layout.scale;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return x >= left && x <= left + 200 * layout.scale
      && y >= top && y <= top + 250 * layout.scale;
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
      const pixelWidth = this.track.clientWidth * (region.end - region.start) / totalFrames;
      const label = regionLabel(region);
      if (pixelWidth >= label.length * 7 + 10) {
        const text = element('span', 'audio-region-label', label);
        segment.append(text);
      }
    }
    this.scale.replaceChildren(...[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
      const tick = element('span', 'audio-axis-tick', formatTime(duration * fraction));
      tick.style.left = `${fraction * 100}%`;
      tick.classList.toggle('start', fraction === 0);
      tick.classList.toggle('end', fraction === 1);
      return tick;
    }));
  }

  prepareScopeWave(positionSeconds) {
    const playing = !!this.player.playing && Number.isFinite(positionSeconds);
    if (this.wasPlaying && !playing) {
      this.burstWave = null;
      this.lastBurstAbsoluteSample = null;
    }
    this.wasPlaying = playing;

    if (playing && this.asset && !this.waveRangeCache.has(this.asset)) {
      const buffer = this.player.currentBuffer?.();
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
    this.updateSummary(snapshot.state, status, now);

    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    const layout = chooseRackLayout(width, height);
    this.setOrientation(layout.orientation);
    const analyserSet = this.player.analysers();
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
    const palette = this.syncPalette();
    this.drawCanvas(layout, palette, now);
    this.raf = requestAnimationFrame(this.draw);
  }

  drawCanvas(layout, palette, now) {
    const dpr = window.devicePixelRatio || 1;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height || !this.ctx) return;
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    if (!layout.scale) return;
    const rack = RACKS[layout.orientation];
    ctx.save();
    ctx.translate(layout.x, layout.y);
    ctx.scale(layout.scale, layout.scale);
    this.drawFlPanel(ctx, rack.panel, palette, layout.orientation);
    this.drawScope(ctx, rack.scope, layout.scale, dpr, now);
    ctx.restore();
  }

  drawFlPanel(ctx, panel, palette, orientation) {
    const { x, y, width } = panel;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#050607';
    ctx.fillRect(0, 0, width, 352);
    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.legend;
    const count = meterSegmentCount(orientation);
    const redStart = meterRedStart(count);
    const rows = [
      { label: 'L', y: 20, value: null, peak: this.leftMeterPeak.value },
      { label: 'R', y: 42, value: null, peak: this.rightMeterPeak.value },
    ];
    rows[0].value = this.currentLeft?.rmsDb ?? -180;
    rows[1].value = this.currentRight?.rmsDb ?? -180;
    const pitchLength = count * 5 - 2;
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      ctx.fillStyle = palette.legend;
      ctx.textAlign = 'left';
      ctx.fillText(row.label, 16, row.y + 5);
      const active = meterLitCount(row.value, count);
      const peakIndex = meterPeakIndex(row.peak, count);
      for (let i = 0; i < count; i++) {
        ctx.fillStyle = i >= redStart
          ? i < active ? palette.redLit : palette.redGhost
          : i < active ? palette.lit : palette.ghost;
        ctx.fillRect(32 + i * 5, row.y, 3, 10);
      }
      if (peakIndex !== null) {
        ctx.fillStyle = peakIndex >= redStart ? VFD_RED.lit : palette.lit;
        ctx.fillRect(32 + peakIndex * 5, row.y, 3, 10);
      }
      ctx.fillStyle = palette.legend;
      ctx.textAlign = 'right';
      ctx.fillText(row.peak <= -60 ? '--.-' : row.peak.toFixed(1), width - 16, row.y + 5);
    }
    ctx.fillStyle = palette.legend;
    ctx.textAlign = 'left';
    for (const mark of LEVEL_MARKS[orientation]) {
      const px = 32 + (mark + 60) / 60 * pitchLength;
      ctx.textAlign = mark === -60 ? 'left' : mark === 0 ? 'right' : 'center';
      ctx.fillText(String(mark), px, 62);
    }

    const bands = this.bandTable;
    const cellWidth = ((width - 40) - 3 * (bands.length - 1)) / bands.length;
    const starts = [100, 222];
    const labels = ['L', 'R'];
    for (let channel = 0; channel < 2; channel++) {
      const top = starts[channel];
      ctx.fillStyle = palette.legend;
      ctx.textAlign = 'left';
      ctx.fillText(labels[channel], 16, top - 8);
      if (channel === 0) {
        ctx.textAlign = 'right';
        ctx.fillText(orientation === 'portrait' ? '1/2 OCT' : '1/3 OCT', width - 16, top - 8);
      }
      const levelsByChannel = channel === 0 ? this.leftBands : this.rightBands;
      const peaksByChannel = channel === 0 ? this.leftBandPeaks : this.rightBandPeaks;
      for (let i = 0; i < bands.length; i++) {
        const blockCount = blocks(levelsByChannel[i], -10, 3, 20);
        const peakValue = peaksByChannel[i]?.value ?? -180;
        const peakBlock = peakValue <= -70 ? null : Math.min(19, blocks(peakValue, -10, 3, 20));
        const blockX = 24 + i * (cellWidth + 3);
        for (let r = 0; r < 20; r++) {
          ctx.fillStyle = r >= 18
            ? r < blockCount ? palette.redLit : palette.redGhost
            : r < blockCount ? palette.lit : palette.ghost;
          const blockY = top + (19 - r) * 5;
          ctx.fillRect(blockX, blockY, cellWidth, 3);
        }
        if (peakBlock !== null) {
          ctx.fillStyle = peakBlock >= 18 ? palette.redLit : palette.lit;
          ctx.fillRect(blockX, top + (19 - peakBlock) * 5, cellWidth, 3);
        }
      }
    }
    ctx.fillStyle = palette.legend;
    ctx.textAlign = 'center';
    for (const index of BAND_LABEL_INDICES[orientation]) {
      const label = bands[index].label;
      const px = 24 + index * (cellWidth + 3) + cellWidth / 2;
      ctx.fillText(label, px, 334);
    }
    ctx.restore();
  }

  drawScope(ctx, scope, rackScale, dpr, now) {
    const x = scope.x, y = scope.y;
    ctx.fillStyle = '#16181a';
    roundedRect(ctx, x, y, 200, 250, 6);
    ctx.fill();
    ctx.fillStyle = '#000';
    roundedRect(ctx, x + 10, y + 10, 180, 230, 4);
    ctx.fill();
    const scale = rackScale * dpr;
    const physicalWidth = Math.max(1, Math.round(180 * scale));
    const physicalHeight = Math.max(1, Math.round(230 * scale));
    const source = this.vectorscope?.draw({
      width: physicalWidth,
      height: physicalHeight,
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
    });
    if (source) {
      ctx.save();
      roundedRect(ctx, x + 10, y + 10, 180, 230, 4);
      ctx.clip();
      ctx.drawImage(source, x + 10, y + 10, 180, 230);
      ctx.restore();
    }

    ctx.save();
    const pixel = 1 / scale;
    const snap = (value) => (Math.round(value * scale) + 0.5) / scale;
    ctx.strokeStyle = 'rgba(120, 150, 130, 0.22)';
    ctx.lineWidth = pixel;
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      const gridX = snap(x + 20 + i * 20);
      const gridY = snap(y + 24 + i * 20);
      ctx.moveTo(gridX, y + 24);
      ctx.lineTo(gridX, y + 184);
      ctx.moveTo(x + 20, gridY);
      ctx.lineTo(x + 180, gridY);
    }
    ctx.stroke();
    ctx.restore();
  }
}
