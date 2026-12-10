export const VFD_STORAGE_KEY = 'mn1ts.vfdColor';
export const VFD_DEFAULT_COLOR = 'cyan';
export const VFD_PALETTE = Object.freeze({
  green: Object.freeze({ label: 'グリーン', lit: '#86d9a6', ghost: '#14231a', legend: '#5d9a75' }),
  amber: Object.freeze({ label: 'アンバー', lit: '#e9b768', ghost: '#271f12', legend: '#a5824b' }),
  cyan: Object.freeze({ label: 'シアン', lit: '#78d8cf', ghost: '#0f2422', legend: '#549a94' }),
  blue: Object.freeze({ label: 'ブルー', lit: '#8aaee8', ghost: '#121b2a', legend: '#627cab' }),
});
export const VFD_RED = Object.freeze({ lit: '#d86b62', ghost: '#2a1615' });
export const RACK_SIZES = Object.freeze({
  landscape: Object.freeze({ width: 680, height: 372 }),
  portrait: Object.freeze({ width: 320, height: 632 }),
});

let inMemoryColor = VFD_DEFAULT_COLOR;

export function normalizeVfdColor(value) {
  return Object.hasOwn(VFD_PALETTE, value) ? value : VFD_DEFAULT_COLOR;
}

export function loadVfdColor() {
  try {
    inMemoryColor = normalizeVfdColor(globalThis.localStorage.getItem(VFD_STORAGE_KEY));
  } catch {
    // Keep the selection in memory when storage is unavailable.
  }
  return inMemoryColor;
}

export function saveVfdColor(value) {
  inMemoryColor = normalizeVfdColor(value);
  try {
    globalThis.localStorage.setItem(VFD_STORAGE_KEY, inMemoryColor);
  } catch {
    // The in-memory selection remains available for this page.
  }
  return inMemoryColor;
}

export function meterSegmentCount(orientation) {
  return orientation === 'portrait' ? 40 : 70;
}

export function meterRedStart(count) {
  return Math.ceil(count * 54 / 60);
}

export function meterLitCount(rmsDb, count) {
  return Math.max(0, Math.min(count, Math.floor((rmsDb + 60) / 60 * count)));
}

export function meterPeakIndex(peakDb, count) {
  if (peakDb <= -60) return null;
  return Math.min(count - 1, Math.floor((peakDb + 60) / 60 * count));
}

export function chooseRackLayout(width, height) {
  const landscapeSize = RACK_SIZES.landscape;
  const portraitSize = RACK_SIZES.portrait;
  const landscapeScale = Math.min(width / landscapeSize.width, height / landscapeSize.height);
  const portraitScale = Math.min(width / portraitSize.width, height / portraitSize.height);
  const orientation = portraitScale > landscapeScale ? 'portrait' : 'landscape';
  const { width: rackWidth, height: rackHeight } = RACK_SIZES[orientation];
  const scale = Math.max(0, orientation === 'portrait' ? portraitScale : landscapeScale);
  return {
    orientation,
    scale,
    width: rackWidth,
    height: rackHeight,
    x: (width - rackWidth * scale) / 2,
    y: (height - rackHeight * scale) / 2,
  };
}

const WAVE_DIVISIONS = Object.freeze([0.1, 0.2, 0.5, 1, 2, 5, 10]);
const WAVE_QUIET_SAMPLES = 96;
const WAVE_TRIGGER_THRESHOLD = 0.01;

export function automaticScopeMode(regions) {
  return regions.some((region) => region.route === 'L-R' || region.route === 'pan') ? 'phase' : 'wave';
}

export function waveTimeDivision(region) {
  if (region?.type === 'burst' || region?.type === 'sweep') return 2;
  if (region?.type !== 'tone' || !Number.isFinite(region.freq) || region.freq <= 0) return 1;
  const required = 2.5 * 1000 / region.freq;
  return WAVE_DIVISIONS.find((division) => 8 * division >= required) ?? 10;
}

export function waveDivisionLabel(divisionMs) {
  return `${divisionMs}MS/DIV`;
}

export function waveTimeAxis(regions, positionSeconds = null, sampleRate = 48000) {
  const signals = regions.filter((region) => region.type !== 'gap' && region.type !== 'silence');
  if (!signals.length) return { division: 1, region: null };
  if (!Number.isFinite(positionSeconds)) {
    const region = signals[0];
    return { division: waveTimeDivision(region), region };
  }

  const frame = positionSeconds * sampleRate;
  const current = regions.find((region) => frame >= region.start && frame < region.end);
  const region = current && current.type !== 'gap' && current.type !== 'silence'
    ? current
    : signals.filter((candidate) => candidate.end <= frame).at(-1) ?? signals[0];
  return { division: waveTimeDivision(region), region };
}

export function waveRangeDb(peak) {
  if (!Number.isFinite(peak) || peak <= 0) return -60;
  const db = 20 * Math.log10(peak);
  return Math.max(-60, 6 * Math.ceil(db / 6 - 1e-9)) || 0;
}

export function waveWindowSamples(divisionMs, sampleRate) {
  return Math.max(1, Math.round(8 * divisionMs * sampleRate / 1000));
}

export function waveSampleAt(samples, position) {
  if (!samples?.length) return 0;
  const index = Math.max(0, Math.min(samples.length - 1, position));
  const lower = Math.floor(index);
  const upper = Math.min(samples.length - 1, lower + 1);
  return samples[lower] + (samples[upper] - samples[lower]) * (index - lower);
}

export function chooseWaveTriggerChannel(left, right, windowSamples) {
  const count = Math.max(0, Math.min(windowSamples, left?.length ?? 0, right?.length ?? 0));
  let leftEnergy = 0, rightEnergy = 0;
  for (let i = 0; i < count; i++) {
    const l = left[left.length - count + i];
    const r = right[right.length - count + i];
    leftEnergy += l * l;
    rightEnergy += r * r;
  }
  return rightEnergy > leftEnergy ? 1 : 0;
}

export function findAutoTrigger(samples, windowSamples) {
  const n = samples?.length ?? 0;
  const width = Math.floor(windowSamples);
  if (!n || width <= 0 || width >= n) return null;
  const latestStart = n - width;
  const padding = Math.min(latestStart, 2400);
  const firstStart = latestStart - padding;
  let max = 0;
  for (let i = firstStart; i <= latestStart; i++) max = Math.max(max, Math.abs(samples[i]));
  if (max < 0.001) return null;

  const hysteresis = max * 0.1;
  let armed = false;
  let trigger = null;
  for (let i = firstStart + 1; i <= latestStart; i++) {
    const previous = samples[i - 1];
    const current = samples[i];
    if (current <= -hysteresis) armed = true;
    if (armed && previous < 0 && current >= 0) {
      trigger = i - 1 + (-previous / (current - previous));
      armed = false;
    }
  }
  return trigger;
}

function forEachBurstOnset(samples, visit, quietSamples, threshold) {
  let quiet = 0;
  for (let i = 0; i < (samples?.length ?? 0); i++) {
    if (i > 0) quiet = Math.abs(samples[i - 1]) < threshold ? quiet + 1 : 0;
    if (i >= quietSamples && quiet >= quietSamples && Math.abs(samples[i]) >= threshold) {
      if (visit(i) === false) return;
    }
  }
}

export function findBurstOnset(samples, { quietSamples = WAVE_QUIET_SAMPLES, threshold = WAVE_TRIGGER_THRESHOLD } = {}) {
  let onset = null;
  forEachBurstOnset(samples, (index) => {
    onset = index;
    return false;
  }, quietSamples, threshold);
  return onset;
}

export function findLatestBurstCapture(samples, windowSamples, samplesPerDivision, {
  quietSamples = WAVE_QUIET_SAMPLES,
  threshold = WAVE_TRIGGER_THRESHOLD,
} = {}) {
  const n = samples?.length ?? 0;
  const width = Math.floor(windowSamples);
  const division = Math.floor(samplesPerDivision);
  let latest = null;
  forEachBurstOnset(samples, (onset) => {
    const start = onset - division;
    if (start >= 0 && start + width <= n) latest = { onset, start };
  }, quietSamples, threshold);
  return latest;
}

export function decayFactor(dtMs) {
  return 0.5 ** (Math.max(0, Math.min(100, dtMs)) / 10);
}

export function beamExposure(dtMs) {
  return 3 * 0.8 * Math.max(0, Math.min(100, dtMs)) / 32;
}

export function beamPeriod(len) {
  return Math.min(100, 2 + len / 100);
}

export function flickerGain(time, len) {
  const period = beamPeriod(len);
  return 1 - 0.26 * (0.5 - 0.5 * Math.cos(2 * Math.PI * time / period));
}

export const VECTOR_FONT = Object.freeze({
  '0': [[0,0,4,0],[4,0,4,6],[4,6,0,6],[0,6,0,0],[0,6,4,0]],
  '1': [[1,1,2,0],[2,0,2,6],[1,6,3,6]],
  '2': [[0,1,1,0],[1,0,3,0],[3,0,4,1],[4,1,4,2],[4,2,0,6],[0,6,4,6]],
  '3': [[0,0,4,0],[4,0,2,2.5],[2,2.5,3,2.5],[3,2.5,4,3.5],[4,3.5,4,5],[4,5,3,6],[3,6,1,6],[1,6,0,5]],
  '4': [[3,6,3,0],[3,0,0,4],[0,4,4,4]],
  '5': [[4,0,0,0],[0,0,0,2.5],[0,2.5,3,2.5],[3,2.5,4,3.5],[4,3.5,4,5],[4,5,3,6],[3,6,0,6]],
  '6': [[3,0,1,0],[1,0,0,1.5],[0,1.5,0,5],[0,5,1,6],[1,6,3,6],[3,6,4,5],[4,5,4,3.5],[4,3.5,3,2.5],[3,2.5,0,2.5]],
  '7': [[0,0,4,0],[4,0,1.5,6]],
  '8': [[1,0,3,0],[3,0,4,1],[4,1,4,2],[4,2,3,3],[3,3,1,3],[1,3,0,2],[0,2,0,1],[0,1,1,0],[3,3,4,4],[4,4,4,5],[4,5,3,6],[3,6,1,6],[1,6,0,5],[0,5,0,4],[0,4,1,3]],
  '9': [[4,3.5,1,3.5],[1,3.5,0,2.5],[0,2.5,0,1],[0,1,1,0],[1,0,3,0],[3,0,4,1],[4,1,4,5],[4,5,3,6],[3,6,1,6]],
  '+': [[2,1.5,2,4.5],[0.5,3,3.5,3]],
  '-': [[0.5,3,3.5,3]],
  '.': [[1.7,5.5,2.3,6]],
  'A': [[0,6,2,0],[2,0,4,6],[1,3.5,3,3.5]],
  'B': [[0,0,0,6],[0,0,3,0],[3,0,4,1],[4,1,4,2],[4,2,3,3],[0,3,3,3],[3,3,4,4],[4,4,4,5],[4,5,3,6],[3,6,0,6]],
  'C': [[4,1,3,0],[3,0,1,0],[1,0,0,1],[0,1,0,5],[0,5,1,6],[1,6,3,6],[3,6,4,5]],
  'D': [[0,0,0,6],[0,0,2.5,0],[2.5,0,4,1.5],[4,1.5,4,4.5],[4,4.5,2.5,6],[2.5,6,0,6]],
  'E': [[4,0,0,0],[0,0,0,6],[0,6,4,6],[0,3,3,3]],
  'F': [[4,0,0,0],[0,0,0,6],[0,3,3,3]],
  'H': [[0,0,0,6],[4,0,4,6],[0,3,4,3]],
  'I': [[1,0,3,0],[2,0,2,6],[1,6,3,6]],
  'L': [[0,0,0,6],[0,6,4,6]],
  'M': [[0,6,0,0],[0,0,2,3],[2,3,4,0],[4,0,4,6]],
  'O': [[1,0,3,0],[3,0,4,1],[4,1,4,5],[4,5,3,6],[3,6,1,6],[1,6,0,5],[0,5,0,1],[0,1,1,0]],
  'P': [[0,6,0,0],[0,0,3,0],[3,0,4,1],[4,1,4,2],[4,2,3,3],[3,3,0,3]],
  'R': [[0,6,0,0],[0,0,3,0],[3,0,4,1],[4,1,4,2],[4,2,3,3],[3,3,0,3],[2,3,4,6]],
  'S': [[4,1,3,0],[3,0,1,0],[1,0,0,1],[0,1,0,2],[0,2,1,3],[1,3,3,3],[3,3,4,4],[4,4,4,5],[4,5,3,6],[3,6,1,6],[1,6,0,5]],
  'V': [[0,0,2,6],[2,6,4,0]],
  'W': [[0,0,1,6],[1,6,2,3],[2,3,3,6],[3,6,4,0]],
  '/': [[0.5,6,3.5,0]],
});

export function vectorTextStart(text, x, scale = 1, align = 'left') {
  const width = text.length * 6 * scale;
  if (align === 'center') return x - width / 2;
  if (align === 'right') return x - width;
  return x;
}

export function vectorTextLines(text, x, y, scale = 1, align = 'left') {
  const start = vectorTextStart(text, x, scale, align);
  const lines = [];
  for (let i = 0; i < text.length; i++) {
    for (const [x1, y1, x2, y2] of VECTOR_FONT[text[i]] ?? []) {
      lines.push([
        start + i * 6 * scale + x1 * scale,
        y + y1 * scale,
        start + i * 6 * scale + x2 * scale,
        y + y2 * scale,
      ]);
    }
  }
  return lines;
}
