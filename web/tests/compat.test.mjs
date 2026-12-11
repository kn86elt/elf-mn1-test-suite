import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { mixHex } from '../src/ui/vfd.js';

const web = new URL('../', import.meta.url);

test('the source avoids features that older browsers lack', async () => {
  const files = (await readdir(new URL('src/', web), { recursive: true })).filter((name) => name.endsWith('.js'));
  assert.ok(files.length > 15);
  for (const name of files) {
    assert.doesNotMatch(await readFile(new URL(`src/${name.replaceAll('\\', '/')}`, web), 'utf8'), /structuredClone\(/, name);
  }
  assert.doesNotMatch(await readFile(new URL('styles.css', web), 'utf8'), /color-mix\(/);
  const main = await readFile(new URL('src/main.js', web), 'utf8');
  assert.equal(main.match(/^import .*$/m)[0], "import './core/compat.js';");
});

test('the audio screen is not laid out with a grid, whose rows collapse in Safari 14', async () => {
  const css = await readFile(new URL('styles.css', web), 'utf8');
  const rules = css.match(/[^{}]*(?:#stage|\.audio-view)[^{}]*\{[^{}]*\}/g);
  assert.ok(rules.length > 10);
  for (const rule of rules) assert.doesNotMatch(rule, /display:\s*grid|grid-template|grid-row/, rule);
});

test('missing built-ins are added, and plain data is copied deeply', async () => {
  const saved = { at: Array.prototype.at, hasOwn: Object.hasOwn };
  delete Array.prototype.at;
  delete Object.hasOwn;
  try {
    const { clonePlain } = await import('../src/core/compat.js?without-built-ins');
    assert.notEqual(Array.prototype.at, undefined);
    assert.notEqual(Array.prototype.at, saved.at);
    assert.equal([1, 2, 3].at(-1), 3);
    assert.equal([].at(-1), undefined);
    assert.equal(Object.hasOwn({ own: 1 }, 'own'), true);
    assert.equal(Object.hasOwn({}, 'toString'), false);

    const source = { color: [1, 2, 3], nested: { list: [{ a: null }], flag: true } };
    const copy = clonePlain(source);
    assert.deepEqual(copy, source);
    copy.color[0] = 9;
    copy.nested.list[0].a = 1;
    assert.deepEqual(source, { color: [1, 2, 3], nested: { list: [{ a: null }], flag: true } });
  } finally {
    Object.defineProperty(Array.prototype, 'at', { value: saved.at, configurable: true, writable: true });
    Object.defineProperty(Object, 'hasOwn', { value: saved.hasOwn, configurable: true, writable: true });
  }
});

test('the region colour equals the former CSS mix', () => {
  assert.equal(mixHex('#0f2422', '#549a94', 0.45), 'rgb(46, 89, 85)');
});
