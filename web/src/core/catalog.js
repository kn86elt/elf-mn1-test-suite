// Catalog validation (mirror of tools/tsassets/catalog.py, minus JSON Schema).
// An invalid catalog keeps the app in a safe Error state: no test can start.

import { clonePlain } from './compat.js';

export const STATIC_RENDERERS = new Set([
  'monoscope', 'solid', 'colorBars', 'gradient', 'nearLevels', 'pixelPattern', 'text',
  'gammaCheck', 'colorDifference', 'uniformGrid', 'stripeBands',
]);
export const RUNTIME_RENDERERS = new Set(['motion', 'pcm', 'avSync', 'stereoScene', 'tracking', 'checkerDemo']);
export const KNOWN_RENDERERS = new Set([...STATIC_RENDERERS, ...RUNTIME_RENDERERS]);
const CATEGORY_PREFIX = { display: 'D', audio: 'A', stereo: 'S', tracking: 'T', demo: 'M' };
const TEXT_KEYS = ['name', 'guide', 'watch'];

export class CatalogError extends Error {}

const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function inConstraint(value, c) {
  if (Array.isArray(c)) return c.some((v) => deepEqual(v, value));
  if (typeof value !== 'number' || !(value >= c.min && value <= c.max)) return false;
  if (c.step) {
    const k = (value - c.min) / c.step;
    return Math.abs(k - Math.round(k)) < 1e-9;
  }
  return true;
}

/** Returns a list of error strings; empty when valid. */
export function validateCatalog(catalog, i18n) {
  const errors = [];
  if (!catalog || catalog.schemaVersion !== 1 || !Array.isArray(catalog.tests)) {
    return ['catalog: schemaVersion 1 with a tests array is required'];
  }
  const seen = new Set();
  for (const t of catalog.tests) {
    const id = t?.id ?? '?';
    if (typeof id !== 'string' || !/^[DASTM][0-9]{2}$/.test(id)) errors.push(`${id}: invalid id`);
    if (seen.has(id)) errors.push(`${id}: duplicate id`);
    seen.add(id);
    if (!KNOWN_RENDERERS.has(t.renderer)) errors.push(`${id}: unknown renderer ${JSON.stringify(t.renderer)}`);
    const prefix = CATEGORY_PREFIX[t.category];
    if (!prefix) errors.push(`${id}: unknown category ${t.category}`);
    else if (!String(id).startsWith(prefix)) errors.push(`${id}: id prefix does not match category ${t.category}`);
    if (!Array.isArray(t.targets) || t.targets.length === 0) errors.push(`${id}: targets required`);
    const defaults = t.defaults ?? {};
    for (const [name, c] of Object.entries(t.constraints ?? {})) {
      if (!(name in defaults)) errors.push(`${id}: constraint ${name} has no default`);
      else if (!inConstraint(defaults[name], c)) errors.push(`${id}: default ${name}=${JSON.stringify(defaults[name])} violates constraint`);
    }
    (t.sequence ?? []).forEach((step, k) => {
      try {
        checkParams(t, step.params ?? {});
      } catch (e) {
        errors.push(`${id}: sequence[${k}]: ${e.message}`);
      }
      if ('asset' in step && !(t.assets ?? []).includes(step.asset)) errors.push(`${id}: sequence[${k}]: asset ${step.asset} is not one of the test's assets`);
    });
    if (t.category === 'audio' && !(t.assets?.length > 0)) errors.push(`${id}: audio test without assets`);
    const text = i18n?.tests?.[id];
    if (!text) errors.push(`${id}: no i18n text`);
    else for (const k of TEXT_KEYS) if (!text[k]) errors.push(`${id}: i18n missing ${k}`);
  }
  return errors;
}

/** Merge params over defaults; throws CatalogError on unknown or out-of-range values. */
export function checkParams(test, params = {}) {
  const merged = clonePlain(test.defaults ?? {});
  const constraints = test.constraints ?? {};
  for (const [k, v] of Object.entries(params)) {
    if (!(k in merged)) throw new CatalogError(`${test.id}: unknown parameter ${k}`);
    if (k in constraints && !inConstraint(v, constraints[k])) throw new CatalogError(`${test.id}: ${k}=${JSON.stringify(v)} out of range`);
    merged[k] = v;
  }
  return merged;
}

/** Enumerated options for a parameter (array constraints, or a range expanded by step). */
export function paramOptions(test, name) {
  const c = test.constraints?.[name];
  if (!c) return null;
  if (Array.isArray(c)) return c;
  const out = [];
  for (let v = c.min; v <= c.max + 1e-9; v += c.step ?? 1) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/**
 * The variations a one-key run steps through: [{params, assetIndex}], from
 * test.sequence, or a single step with the defaults and the first asset.
 */
export function testSteps(test) {
  const seq = test.sequence?.length ? test.sequence : [{}];
  return seq.map((s) => ({
    params: checkParams(test, s.params ?? {}),
    assetIndex: s.asset ? test.assets.indexOf(s.asset) : 0,
  }));
}

export function testsForTarget(catalog, target) {
  return catalog.tests.filter((t) => t.targets.includes(target));
}
