import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateCatalog, checkParams, paramOptions, testsForTarget, CatalogError } from '../src/core/catalog.js';
import { App, fmtValue } from '../src/ui/app.js';
import { shared } from './helpers.mjs';

const catalog = shared('tests/catalog.json');
const i18n = shared('i18n/ja.json');
const byId = (id) => catalog.tests.find((t) => t.id === id);

test('shipped catalog is valid', () => {
  assert.deepEqual(validateCatalog(catalog, i18n), []);
});

test('every test uses only non-empty name, guide and watch copy', () => {
  const oldKeys = ['purpose', 'howto', 'expected', 'anomalies', 'limits'];
  for (const [id, copy] of Object.entries(i18n.tests)) {
    assert.deepEqual(Object.keys(copy).sort(), ['guide', 'name', 'watch'], id);
    for (const key of ['name', 'guide', 'watch']) assert.ok(copy[key].trim(), `${id}: ${key}`);
    for (const key of oldKeys) assert.ok(!(key in copy), `${id}: stale ${key}`);
  }
});

test('parameter formatting follows the simplified names, values and units', () => {
  const cases = [
    ['level', 191, '75%'], ['level', 255, '100%'], ['steps', 0, '連続'],
    ['channel', 'all', '4色'], ['range', 'black', '黒側'],
    ['orientation', 'vertical', '縦縞'], ['mode', 'whiteOnBlack', '黒地に白'],
    ['wrap', 'bounce', '跳ね返る'], ['periodPx', 2, '2 px'],
    ['speedPxPerSec', 4, '4 px/秒'], ['sizePx', 8, '8 px'], ['spacingPx', 16, '16 px'],
  ];
  for (const [name, value, expected] of cases) assert.equal(fmtValue(i18n, name, value), expected);
  assert.equal(i18n.params.balls, 'ボールの数');
});

test('RGB parameter values use common color names and readable gray levels', () => {
  const namedColors = [
    [[0, 0, 0], '黒'], [[255, 255, 255], '白'], [[255, 0, 0], '赤'], [[0, 255, 0], '緑'],
    [[0, 0, 255], '青'], [[0, 255, 255], 'シアン'], [[255, 0, 255], 'マゼンタ'], [[255, 255, 0], '黄'],
  ];
  for (const [rgb, label] of namedColors) assert.equal(fmtValue(i18n, 'color', rgb), label);
  assert.equal(fmtValue(i18n, 'base', [16, 16, 16]), 'グレー 16');
  assert.equal(fmtValue(i18n, 'background', [128, 128, 128]), 'グレー 128');
  assert.equal(fmtValue(i18n, 'color', [12, 34, 56]), '(12, 34, 56)');
});

test('leaving fullscreen while help is open closes help and keeps the current test', () => {
  const calls = [];
  const app = Object.create(App.prototype);
  app.fullscreenRun = true;
  app.help = { isOpen: true, close: () => calls.push('close-help') };
  app.el = { stage: { hidden: false } };
  app.quit = () => calls.push('quit');

  app.onFullscreenChange(null);

  assert.equal(app.fullscreenRun, false);
  assert.deepEqual(calls, ['close-help']);
});

test('leaving fullscreen without help still ends the active test', () => {
  const calls = [];
  const app = Object.create(App.prototype);
  app.fullscreenRun = true;
  app.help = { isOpen: false, close: () => calls.push('close-help') };
  app.el = { stage: { hidden: false } };
  app.quit = () => calls.push('quit');

  app.onFullscreenChange(null);

  assert.deepEqual(calls, ['quit']);
});

test('duplicate id, unknown renderer and out-of-range default are rejected', () => {
  const c = structuredClone(catalog);
  c.tests.push(structuredClone(c.tests[0]));
  c.tests[1].renderer = 'nope';
  c.tests.find((t) => t.id === 'D07').defaults.periodPx = 3;
  const errors = validateCatalog(c, i18n).join('\n');
  assert.match(errors, /duplicate id/);
  assert.match(errors, /unknown renderer/);
  assert.match(errors, /D07: default periodPx=3 violates constraint/);
  assert.deepEqual(validateCatalog(null, i18n), ['catalog: schemaVersion 1 with a tests array is required']);
});

test('checkParams merges, rejects unknown keys and out-of-range values', () => {
  const ranged = { id: 'RANGE', defaults: { level: 4 }, constraints: { level: { min: 0, max: 8, step: 2 } } };
  assert.equal(checkParams(byId('D07'), { periodPx: 8 }).periodPx, 8);
  assert.throws(() => checkParams(byId('D07'), { periodPx: 6 }), CatalogError);
  assert.throws(() => checkParams(byId('D07'), { bogus: 1 }), CatalogError);
  assert.deepEqual(checkParams(byId('D02'), { color: [255, 0, 0] }).color, [255, 0, 0]);
  assert.equal(checkParams(ranged, { level: 6 }).level, 6);
  assert.throws(() => checkParams(ranged, { level: 3 }), CatalogError);
  assert.throws(() => checkParams(ranged, { level: 10 }), CatalogError);
});

test('range constraints expand to options; web target shows display/audio/demo only', () => {
  const ranged = { id: 'RANGE', defaults: { level: 4 }, constraints: { level: { min: 0, max: 8, step: 2 } } };
  assert.deepEqual(paramOptions(ranged, 'level'), [0, 2, 4, 6, 8]);
  const cats = new Set(testsForTarget(catalog, 'web').map((t) => t.category));
  assert.deepEqual([...cats].sort(), ['audio', 'demo', 'display']);
});

test('sequence steps must satisfy the constraints and name the test assets', () => {
  const c = structuredClone(catalog);
  c.tests.find((t) => t.id === 'D07').sequence.push({ params: { periodPx: 3 } });
  c.tests.find((t) => t.id === 'A01').sequence.push({ asset: 'audio/a02_phase_500hz.wav' });
  const errors = validateCatalog(c, i18n).join('\n');
  assert.match(errors, /D07: sequence\[7\]: D07: periodPx=3 out of range/);
  assert.match(errors, /A01: sequence\[2\]: asset audio\/a02_phase_500hz.wav is not one of the test's assets/);
});
