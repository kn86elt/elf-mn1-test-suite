import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocks } from '../src/audio/analysis.js';
import {
  VECTOR_FONT, automaticScopeMode, beamExposure, beamPeriod, chooseRackLayout, chooseWaveTriggerChannel,
  decayFactor, findAutoTrigger, findBurstOnset, findLatestBurstCapture, flickerGain,
  FRONT_PANEL_COLOR, SCOPE_PHOSPHOR, TUBE_RECTS, VFD_TUBE, VFD_TUBE_RED,
  loadVfdLook, meterLitCount, meterPeakIndex, meterRedStart, meterSegmentCount, normalizeVfdColor,
  normalizeVfdSwitch, rectsOutside, saveVfdLook, tubeSegments, tubeTexts, tubeWindows,
  vectorTextLines, vectorTextStart, waveDivisionLabel, waveRangeDb, waveSampleAt, waveTimeAxis,
  waveTimeDivision, waveWindowSamples,
} from '../src/ui/vfd.js';
import { shared } from './helpers.mjs';

const near = (actual, expected, tolerance = 1e-12) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('meter segment counts, red threshold, RMS count, and peak marker follow the rack variants', () => {
  assert.equal(meterSegmentCount('landscape'), 80);
  assert.equal(meterSegmentCount('portrait'), 50);
  assert.equal(meterRedStart(80), 72);
  assert.equal(meterRedStart(50), 45);
  assert.equal(meterLitCount(-18, 80), 56);
  assert.equal(meterPeakIndex(-60, 80), null);
  assert.equal(meterPeakIndex(-18, 80), 56);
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

test('glowing tube, scope light, and front panel use the specified colours', () => {
  assert.deepEqual(VFD_TUBE, {
    green: { core: [220, 255, 226], lit: [112, 242, 150], glow: [34, 190, 84], off: [28, 36, 30] },
    amber: { core: [255, 243, 208], lit: [255, 190, 78], glow: [222, 118, 16], off: [38, 33, 26] },
    cyan: { core: [206, 255, 246], lit: [92, 240, 220], glow: [22, 196, 176], off: [27, 36, 35] },
    blue: { core: [226, 236, 255], lit: [130, 176, 255], glow: [46, 98, 232], off: [28, 32, 42] },
  });
  assert.deepEqual(VFD_TUBE_RED, { core: [255, 214, 200], lit: [255, 108, 82], glow: [220, 46, 24], off: [40, 27, 25] });
  assert.deepEqual(SCOPE_PHOSPHOR, {
    green: [0.35, 1, 0.54], amber: [1, 0.66, 0.2], cyan: [0.3, 1, 0.9], blue: [0.36, 0.6, 1],
  });
  assert.deepEqual(FRONT_PANEL_COLOR, [30, 32, 35]);
});

test('every text and segment of the tube lies inside a window of the front panel', () => {
  for (const orientation of ['landscape', 'portrait']) {
    const windows = tubeWindows(orientation);
    const right = TUBE_RECTS[orientation].width - 16;
    const inside = (x, y, width, height) => windows.some((w) => x >= w.x && y >= w.y
      && x + width <= w.x + w.width + 1e-9 && y + height <= w.y + w.height);
    for (const { text, x, y, align } of tubeTexts(orientation)) {
      const width = text.length * 6;
      const left = align === 'left' ? x : align === 'right' ? x - width : x - width / 2;
      assert.ok(inside(left, y - 5, width, 10), `${orientation}: ${text} at ${x}, ${y}`);
    }
    const segments = tubeSegments(orientation);
    for (const s of segments) assert.ok(inside(s.x, s.y, s.width, s.height), `${orientation}: ${JSON.stringify(s)}`);
    const meter = segments.filter((s) => s.part === 'meter' && s.channel === 0);
    const bands = segments.filter((s) => s.part === 'band' && s.channel === 1);
    near(meter[meter.length - 1].x + 3, right, orientation === 'landscape' ? 0 : 1);
    near(bands[bands.length - 1].x + bands[bands.length - 1].width, right, 1e-9);
    assert.equal(meter.filter((s) => s.red).length, orientation === 'landscape' ? 8 : 5);
    assert.equal(meter.length + bands.length, orientation === 'landscape' ? 80 + 31 * 20 : 50 + 20 * 20);
  }
});

test('the shine on the front panel covers everything outside its windows exactly once', () => {
  const area = { left: 2, top: 3, right: 40, bottom: 30 };
  const holes = [
    { left: 5, top: 0, right: 30, bottom: 6 }, // over the upper edge
    { left: 8, top: 10, right: 20, bottom: 18 }, { left: 25, top: 14, right: 50, bottom: 24 }, // side by side, over the right edge
    { left: 60, top: 0, right: 70, bottom: 30 }, // outside
  ];
  const within = (r, x, y) => x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  for (const list of [holes, []]) {
    const parts = rectsOutside(area, list);
    for (let y = 0; y < 35; y++) for (let x = 0; x < 75; x++) {
      const expected = within(area, x, y) && !list.some((h) => within(h, x, y)) ? 1 : 0;
      assert.equal(parts.filter((p) => within(p, x, y)).length, expected, `${x}, ${y}`);
    }
  }
  assert.deepEqual(rectsOutside(area, []), [area]);
});

test('the look is read from storage, and only "off" switches the texture or the panel off', () => {
  assert.equal(normalizeVfdSwitch(null), true);
  assert.equal(normalizeVfdSwitch('on'), true);
  assert.equal(normalizeVfdSwitch('off'), false);
  assert.equal(normalizeVfdSwitch('unknown'), true);

  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map();
  const use = (storage) => Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  try {
    use({ getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) });
    assert.deepEqual(loadVfdLook(), { color: 'cyan', texture: true, panel: true, light: false });
    saveVfdLook({ color: 'amber', texture: false, panel: false, light: true });
    assert.deepEqual(Object.fromEntries(store), { 'mn1ts.vfdColor': 'amber', 'mn1ts.vfdTexture': 'off', 'mn1ts.vfdPanel': 'off', 'mn1ts.vfdLight': 'on' });
    use({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
    saveVfdLook({ color: 'blue', texture: true, panel: false, light: true });
    assert.deepEqual(loadVfdLook(), { color: 'blue', texture: true, panel: false, light: true });
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});
