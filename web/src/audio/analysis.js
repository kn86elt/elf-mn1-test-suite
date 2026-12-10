const FLOOR_DBFS = -180;
const MIN_AMPLITUDE = 1e-9;
const SQRT2 = Math.SQRT2;
const BAND_LABELS = [
  '20', '25', '31.5', '40', '50', '63', '80', '100', '125', '160', '200', '250', '315', '400', '500', '630', '800',
  '1k', '1.25k', '1.6k', '2k', '2.5k', '3.15k', '4k', '5k', '6.3k', '8k', '10k', '12.5k', '16k', '20k',
];
const HALF_OCTAVE_LABELS = [
  '22.4', '31.5', '45', '63', '90', '125', '180', '250', '355', '500', '710',
  '1k', '1.4k', '2k', '2.8k', '4k', '5.6k', '8k', '11.2k', '16k',
];

export function dbfs(x) {
  return x <= MIN_AMPLITUDE ? FLOOR_DBFS : 20 * Math.log10(x);
}

export function levels(samples) {
  const start = Math.max(0, samples.length - 2048);
  const count = samples.length - start;
  if (!count) return { rmsDb: FLOOR_DBFS, peakDb: FLOOR_DBFS };
  let sumSquares = 0;
  let peak = 0;
  for (let i = start; i < samples.length; i++) {
    const x = samples[i];
    sumSquares += x * x;
    peak = Math.max(peak, Math.abs(x));
  }
  return { rmsDb: dbfs(Math.sqrt(sumSquares / count)), peakDb: dbfs(peak) };
}

export class PeakHold {
  constructor(initialValue = FLOOR_DBFS) {
    this.value = initialValue;
    this.holdSec = 0;
  }

  update(db, dtSec) {
    const dt = Math.max(0, dtSec);
    if (db >= this.value) {
      this.value = db;
      this.holdSec = 0;
      return this.value;
    }
    const previousHold = this.holdSec;
    this.holdSec += dt;
    const decaySec = Math.max(0, this.holdSec - 1) - Math.max(0, previousHold - 1);
    if (decaySec > 0) this.value = Math.max(db, this.value - 20 * decaySec);
    return this.value;
  }
}

export function correlation(left, right) {
  const count = Math.min(left.length, right.length);
  if (!count) return null;
  let cross = 0;
  let leftSquares = 0;
  let rightSquares = 0;
  for (let i = 0; i < count; i++) {
    const l = left[i], r = right[i];
    cross += l * r;
    leftSquares += l * l;
    rightSquares += r * r;
  }
  if (dbfs(Math.sqrt(leftSquares / count)) < -70 || dbfs(Math.sqrt(rightSquares / count)) < -70) return null;
  return Math.max(-1, Math.min(1, cross / Math.sqrt(leftSquares * rightSquares)));
}

export function goniometer(left, right) {
  return { x: (right - left) / SQRT2, y: (left + right) / SQRT2 };
}

export const BANDS = BAND_LABELS.map((label, index) => {
  const n = index - 17;
  const fc = 1000 * 2 ** (n / 3);
  return { n, fc, low: fc * 2 ** (-1 / 6), high: fc * 2 ** (1 / 6), label };
});

export const HALF_OCTAVE_BANDS = HALF_OCTAVE_LABELS.map((label, index) => {
  const n = index - 11;
  const fc = 1000 * 2 ** (n / 2);
  return { n, fc, low: fc * 2 ** (-1 / 4), high: fc * 2 ** (1 / 4), label };
});

export function bandLevels(dbBins, sampleRate, fftSize, bands = BANDS) {
  return bands.map(({ fc, low, high }) => {
    let power = 0;
    let count = 0;
    for (let k = 1; k < dbBins.length; k++) {
      const frequency = k * sampleRate / fftSize;
      if (frequency < low || frequency >= high) continue;
      const db = dbBins[k];
      if (Number.isFinite(db)) power += 10 ** (db / 10);
      count++;
    }
    if (count) return power > 0 ? 10 * Math.log10(power) : FLOOR_DBFS;
    const nearest = Math.max(1, Math.min(dbBins.length - 1, Math.round(fc * fftSize / sampleRate)));
    return dbBins[nearest] ?? FLOOR_DBFS;
  });
}

export function blocks(db, top = -10, step = 3, count = 24) {
  return Math.max(0, Math.min(count, Math.floor((db - (top - step * count)) / step)));
}

export function logX(f, f0 = 20, f1 = 20000) {
  return Math.log(f / f0) / Math.log(f1 / f0);
}
