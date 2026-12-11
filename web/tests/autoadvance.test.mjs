import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AutoAdvance } from '../src/core/autoadvance.js';

const run = (auto, calls) => {
  for (const [now, ended, blocked, expected] of calls) assert.equal(auto.update(now, ended, blocked), expected, `at ${now} ms`);
};
const enabled = (delayMs) => Object.assign(new AutoAdvance(delayMs), { enabled: true });

test('advances once, 1.0 s after the end', () => {
  run(enabled(), [[0, true, false, false], [999, true, false, false], [1000, true, false, true], [1001, true, false, false]]);
});

test('help in the middle starts the wait over', () => {
  run(enabled(), [[0, true, false, false], [500, true, true, false], [1200, true, false, false], [2199, true, false, false], [2200, true, false, true]]);
});

test('playing again in the middle starts the wait over', () => {
  run(enabled(), [[0, true, false, false], [500, false, false, false], [1400, true, false, false], [2400, true, false, true]]);
});

test('a 10 s wait starts over on restart()', () => {
  const auto = enabled(10000);
  run(auto, [[0, true, false, false]]);
  auto.restart();
  run(auto, [[6000, true, false, false], [15999, true, false, false], [16000, true, false, true]]);
});

test('waits from the moment it is turned on', () => {
  const auto = new AutoAdvance();
  run(auto, [[0, true, false, false], [5000, true, false, false]]);
  auto.enabled = true;
  run(auto, [[6000, true, false, false], [7000, true, false, true]]);
});
