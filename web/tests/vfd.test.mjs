import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocks } from '../src/audio/analysis.js';
import {
  VECTOR_FONT, automaticScopeMode, beamExposure, beamPeriod, chooseRackLayout, chooseWaveTriggerChannel,
  decayFactor, findAutoTrigger, findBurstOnset, findLatestBurstCapture, flickerGain,
  meterLitCount, meterPeakIndex, meterRedStart, meterSegmentCount, normalizeVfdColor,
  vectorTextLines, vectorTextStart, waveDivisionLabel, waveRangeDb, waveSampleAt, waveTimeAxis,
  waveTimeDivision, waveWindowSamples,
} from '../src/ui/vfd.js';
import { shared } from './helpers.mjs';

const near = (actual, expected, tolerance = 1e-12) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('meter segment counts, red threshold, RMS count, and peak marker follow the rack variants', () => {
  assert.equal(meterSegmentCount('landscape'), 70);
  assert.equal(meterSegmentCount('portrait'), 40);
  assert.equal(meterRedStart(70), 63);
  assert.equal(meterRedStart(40), 36);
  assert.equal(meterLitCount(-18, 70), 49);
  assert.equal(meterPeakIndex(-60, 70), null);
  assert.equal(meterPeakIndex(-18, 70), 49);
});

test('three-dB spectrum blocks clamp at the specified 20-step limits', () => {
  assert.equal(blocks(-70, -10, 3, 20), 0);
  assert.equal(blocks(-67, -10, 3, 20), 1);
  assert.equal(blocks(-17, -10, 3, 20), 17);
  assert.equal(blocks(-16, -10, 3, 20), 18);
  assert.equal(blocks(-10, -10, 3, 20), 20);
  assert.equal(blocks(0, -10, 3, 20), 20);
});

test('rack layout picks the greatest uniform scale and favors landscape on ties', () => {
  const wide = chooseRackLayout(1480, 980);
  assert.equal(wide.orientation, 'landscape');
  near(wide.scale, 1480 / 680);
  const tall = chooseRackLayout(390, 426);
  assert.equal(tall.orientation, 'portrait');
  near(tall.scale, 426 / 632);
  assert.equal(chooseRackLayout(680, 632).orientation, 'landscape');
});

test('scope mode follows asset routes and an empty asset defaults to wave', () => {
  const signals = shared('fixtures/audio.json').signals;
  const modes = signals.map((signal) => [signal, automaticScopeMode(signal.regions)]);
  assert.deepEqual(modes.filter(([signal]) => signal.testId === 'A02').map(([, mode]) => mode), ['phase', 'phase']);
  assert.ok(modes.filter(([signal]) => signal.testId === 'A03').every(([, mode]) => mode === 'phase'));
  assert.ok(modes.filter(([signal]) => !['A02', 'A03'].includes(signal.testId)).every(([, mode]) => mode === 'wave'));
  assert.equal(automaticScopeMode([]), 'wave');
});

test('wave time divisions, labels, and preceding signal selection follow region type', () => {
  const tones = [[100, 5], [250, 2], [440, 1], [500, 1], [1000, 0.5], [2000, 0.2], [4000, 0.1], [8000, 0.1]];
  for (const [freq, expected] of tones) assert.equal(waveTimeDivision({ type: 'tone', freq }), expected);
  assert.equal(waveTimeDivision({ type: 'burst' }), 2);
  assert.equal(waveTimeDivision({ type: 'sweep' }), 2);
  assert.equal(waveTimeDivision({ type: 'noise' }), 1);
  assert.equal(waveDivisionLabel(0.5), '0.5MS/DIV');
  const regions = [
    { type: 'tone', start: 0, end: 48000, freq: 440 },
    { type: 'gap', start: 48000, end: 96000 },
    { type: 'tone', start: 96000, end: 144000, freq: 1000 },
  ];
  assert.equal(waveTimeAxis(regions, null).division, 1);
  assert.equal(waveTimeAxis(regions, 1.5).region, regions[0]);
  assert.equal(waveTimeAxis(regions, 2.25).division, 0.5);
  assert.equal(waveTimeAxis([], null).division, 1);
});

test('wave vertical range is a six-dB step that includes the source peak', () => {
  assert.equal(waveRangeDb(10 ** (-18 / 20)), -18);
  assert.equal(waveRangeDb(10 ** (-17.9 / 20)), -12);
  assert.equal(waveRangeDb(0.5), -6);
  assert.equal(waveRangeDb(1), 0);
  assert.equal(waveRangeDb(0), -60);
});

test('AUTO trigger locks the start at an interpolated positive crossing', () => {
  const sampleRate = 48000;
  const width = waveWindowSamples(1, sampleRate);
  for (const phase of [0, 0.37, 1.9, 4.8]) {
    for (let offset = 0; offset <= 200; offset++) {
      const samples = new Float32Array(8192);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = 0.5 * Math.sin(2 * Math.PI * 440 * (i + offset) / sampleRate + phase);
      }
      const trigger = findAutoTrigger(samples, width);
      assert.notEqual(trigger, null);
      assert.ok(Math.abs(waveSampleAt(samples, trigger)) <= 1e-3);
      assert.ok(samples[Math.floor(trigger) + 1] > 0);
    }
  }
  assert.equal(findAutoTrigger(new Float32Array(8192), width), null);
});

test('burst trigger finds the first quiet-to-signal onset and a feasible held window', () => {
  const samples = new Float32Array(8192);
  for (let i = 5000; i < 5480; i++) {
    samples[i] = 0.3 * Math.sin(2 * Math.PI * 2000 * (i - 5000) / 48000 + 0.3);
  }
  assert.equal(findBurstOnset(samples), 5000);
  assert.deepEqual(findLatestBurstCapture(samples, 768, 96), { onset: 5000, start: 4904 });
  assert.equal(findBurstOnset(new Float32Array(8192)), null);
  assert.equal(findLatestBurstCapture(new Float32Array(8192), 768, 96), null);
});

test('vector font contains every specified glyph and aligns measured text width', () => {
  assert.deepEqual(Object.keys(VECTOR_FONT), [...'0123456789+-.ABCDEFHILMOPRSVW/']);
  assert.equal(VECTOR_FONT['1'].length, 3);
  const text = '+0.87';
  const expected = text.split('').reduce((sum, glyph) => sum + VECTOR_FONT[glyph].length, 0);
  assert.equal(vectorTextLines(text, 0, 0).length, expected);
  near(vectorTextStart('M', 100, 1, 'center'), 97);
  near(vectorTextStart('R', 176, 1, 'right'), 170);
  near(vectorTextStart('PHASE', 20, 1.2, 'left'), 20);
  for (const text of ['WAVE', '0.1MS/DIV', '10MS/DIV', ...Array.from({ length: 11 }, (_, i) => `${-60 + i * 6}DBFS`)]) {
    for (const glyph of text) assert.ok(VECTOR_FONT[glyph], `${glyph} is missing from VECTOR_FONT`);
  }
});

test('beam decay, exposure, and flicker use the specified values', () => {
  near(decayFactor(10), 0.5);
  near(beamExposure(16), 1.2);
  near(beamPeriod(0), 2);
  near(beamPeriod(1e6), 100);
  const period = beamPeriod(500);
  near(flickerGain(0, 500), 1);
  near(flickerGain(period / 2, 500), 0.74);
});

test('VFD color values normalize unknown names to cyan', () => {
  assert.equal(normalizeVfdColor('amber'), 'amber');
  assert.equal(normalizeVfdColor('unknown'), 'cyan');
  assert.equal(normalizeVfdColor(null), 'cyan');
});
