import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANDS, HALF_OCTAVE_BANDS, PeakHold, bandLevels, blocks, correlation, dbfs, goniometer, levels } from '../src/audio/analysis.js';

const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('dbfs maps amplitude to dBFS with a silence floor', () => {
  assert.equal(dbfs(1), 0);
  near(dbfs(0.5), -6.0206, 1e-4);
  assert.equal(dbfs(0), -180);
});

test('levels measure RMS and peak over the latest 2048 samples', () => {
  const samples = Float32Array.from({ length: 2048 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * i / 64));
  const result = levels(samples);
  near(result.peakDb, -6.0206, 1e-3);
  near(result.rmsDb, -9.0309, 1e-3);
});

test('PeakHold retains for one second then decays at 20 dB per second', () => {
  const hold = new PeakHold();
  hold.update(-10, 0);
  hold.update(-30, 0.5);
  assert.equal(hold.value, -10);
  hold.update(-30, 0.5);
  assert.equal(hold.value, -10);
  hold.update(-30, 0.5);
  assert.equal(hold.value, -20);
  hold.update(-30, 0.5);
  assert.equal(hold.value, -30);
  hold.update(-40, 1);
  assert.equal(hold.value, -40);
});

test('correlation detects in-phase, inverted, and silent channels', () => {
  const left = [0.25, -0.5, 0.75, -1];
  const same = [...left];
  const inverted = left.map((x) => -x);
  assert.equal(correlation(left, same), 1);
  assert.equal(correlation(left, inverted), -1);
  assert.equal(correlation(left, [0, 0, 0, 0]), null);
});

test('goniometer puts left-only upper-left and right-only upper-right', () => {
  const diagonal = goniometer(1, 0);
  near(diagonal.x, -1 / Math.sqrt(2), 1e-15);
  near(diagonal.y, 1 / Math.sqrt(2), 1e-15);
  const right = goniometer(0, 1);
  near(right.x, 1 / Math.sqrt(2), 1e-15);
  near(right.y, 1 / Math.sqrt(2), 1e-15);
  const vertical = goniometer(1, 1);
  assert.equal(vertical.x, 0);
  near(vertical.y, Math.sqrt(2), 1e-15);
  const horizontal = goniometer(1, -1);
  near(horizontal.x, -Math.sqrt(2), 1e-15);
  assert.equal(horizontal.y, 0);
});

test('BANDS contains 31 third-octave centers from n=-17 through n=13', () => {
  assert.equal(BANDS.length, 31);
  assert.equal(BANDS.find((band) => band.n === 0).fc, 1000);
  for (let i = 1; i < BANDS.length; i++) near(BANDS[i].fc / BANDS[i - 1].fc, 2 ** (1 / 3), 1e-12);
});

test('HALF_OCTAVE_BANDS contains the specified 20 half-octave centers', () => {
  assert.equal(HALF_OCTAVE_BANDS.length, 20);
  assert.equal(HALF_OCTAVE_BANDS.find((band) => band.n === 0).fc, 1000);
  for (let i = 1; i < HALF_OCTAVE_BANDS.length; i++) near(HALF_OCTAVE_BANDS[i].fc / HALF_OCTAVE_BANDS[i - 1].fc, Math.sqrt(2), 1e-12);
  assert.deepEqual(HALF_OCTAVE_BANDS.map(({ label }) => label), [
    '22.4', '31.5', '45', '63', '90', '125', '180', '250', '355', '500', '710',
    '1k', '1.4k', '2k', '2.8k', '4k', '5.6k', '8k', '11.2k', '16k',
  ]);
});

test('bandLevels sums in-band bin power and uses the nearest bin when empty', () => {
  const bins8192 = new Float32Array(8192 / 2 + 1).fill(-60);
  const levels8192 = bandLevels(bins8192, 48000, 8192);
  near(levels8192[BANDS.findIndex((band) => band.n === 0)], -60 + 10 * Math.log10(39), 1e-6);
  assert.equal(levels8192[0], -60);
  const halfOctaveLevels = bandLevels(bins8192, 48000, 8192, HALF_OCTAVE_BANDS);
  near(halfOctaveLevels[HALF_OCTAVE_BANDS.findIndex((band) => band.n === 0)], -60 + 10 * Math.log10(59), 1e-6);
  assert.equal(halfOctaveLevels[0], -60);

  const bins2048 = new Float32Array(2048 / 2 + 1).fill(-60);
  bins2048[1] = -30;
  assert.equal(bandLevels(bins2048, 48000, 2048)[0], -30);
});

test('blocks convert dB level to a clamped count of three-dB blocks', () => {
  assert.equal(blocks(-82), 0);
  assert.equal(blocks(-79), 1);
  assert.equal(blocks(-10), 24);
  assert.equal(blocks(0), 24);
  assert.equal(blocks(-46), 12);
});
