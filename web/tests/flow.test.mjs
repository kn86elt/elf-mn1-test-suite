import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testsForTarget, testSteps } from '../src/core/catalog.js';
import { Flow } from '../src/core/flow.js';
import { shared } from './helpers.mjs';

const catalog = shared('tests/catalog.json');
const flow = new Flow(testsForTarget(catalog, 'web'));
const id = (pos) => (pos.done ? 'done' : `${flow.at(pos).test.id}/${pos.si + 1}`);

test('down walks every step of D02, then moves to D03', () => {
  let pos = flow.find('D02');
  const seen = [id(pos)];
  for (let i = 0; i < 8; i++) {
    pos = flow.next(pos);
    seen.push(id(pos));
  }
  assert.deepEqual(seen, ['D02/1', 'D02/2', 'D02/3', 'D02/4', 'D02/5', 'D02/6', 'D02/7', 'D02/8', 'D03/1']);
  assert.deepEqual(flow.at(flow.find('D02', 2)).step.params.color, [255, 0, 0]);
});

test('up is the exact reverse of down inside Display', () => {
  assert.equal(id(flow.prev(flow.find('D03'))), 'D02/8');
  assert.equal(id(flow.prev(flow.find('D02', 3))), 'D02/3');
  assert.equal(flow.prev(flow.find('D01')), null);
  let pos = flow.find('D01');
  const forward = [];
  while (!pos.done) { forward.push(id(pos)); pos = flow.next(pos); }
  assert.equal(pos.category, 'display');
  assert.equal(forward.length, flow.count('display'));
  assert.ok(forward.every((x) => x.startsWith('D')));
  const backward = [];
  for (let p = flow.prev(pos); p; p = flow.prev(p)) backward.push(id(p));
  assert.deepEqual(backward.reverse(), forward);
});

test('runs stop at category boundaries and expose category-local progress', () => {
  const last = flow.last('display');
  assert.deepEqual(flow.next(last), { done: true, category: 'display' });
  assert.equal(id(flow.prev({ done: true, category: 'display' })), id(last));
  assert.equal(flow.prev(flow.find('A01')), null);
  assert.equal(flow.prev(flow.find('D01')), null);
  assert.deepEqual(flow.nextTest(last), { done: true, category: 'display' });

  const categories = [...new Set(flow.items.map((it) => it.test.category))];
  const allSteps = flow.items.reduce((n, it) => n + it.steps.length, 0);
  assert.equal(categories.reduce((n, c) => n + flow.count(c), 0), allSteps);
  for (const category of categories) {
    const items = flow.items.filter((it) => it.test.category === category);
    let pos = flow.find(items[0].test.id);
    let expectedIndex = 0;
    while (!pos.done) {
      const info = flow.at(pos);
      assert.equal(info.test.category, category);
      assert.equal(info.index, expectedIndex++);
      assert.equal(info.total, flow.count(category));
      pos = flow.next(pos);
    }
    assert.equal(expectedIndex, flow.count(category));
    assert.equal(pos.category, category);
  }
});

test('left/right jump between tests', () => {
  assert.equal(id(flow.nextTest(flow.find('D02', 4))), 'D03/1');
  assert.equal(id(flow.prevTest(flow.find('D02', 4))), 'D02/1');
  assert.equal(id(flow.prevTest(flow.find('D02'))), 'D01/1');
  assert.equal(flow.prevTest(flow.find('D01')), null);
});

test('audio sequences select assets; steps without a sequence use the defaults', () => {
  const a01 = catalog.tests.find((t) => t.id === 'A01');
  assert.deepEqual(testSteps(a01).map((s) => s.assetIndex), [0, 1]);
  assert.equal(testSteps(a01)[1].params.loop, false);
  for (const test of catalog.tests.filter((item) => /^A(?:0[1-9]|1[01])$/.test(item.id))) {
    assert.equal('gainDb' in test.defaults, false, `${test.id} defaults`);
    assert.equal('gainDb' in (test.constraints ?? {}), false, `${test.id} constraints`);
    assert.ok(testSteps(test).every((step) => !('gainDb' in step.params)), `${test.id} steps`);
  }
  const d01 = catalog.tests.find((t) => t.id === 'D01');
  assert.deepEqual(testSteps(d01), [{ params: {}, assetIndex: 0 }]);
  assert.equal(flow.find('D02', 99).si, 0);
});
