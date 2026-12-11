import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestRunner } from '../src/core/runner.js';
import { shared } from './helpers.mjs';

const catalog = shared('tests/catalog.json');
const audioTests = catalog.tests.filter((t) => t.renderer === 'pcm').slice(0, 4);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// unref: a leaked drawing loop must fail the checks below, not keep the process alive
globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 16).unref();
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** Like AudioTestPlayer: stopping takes 50 ms, and one voice may sound at a time. */
class FakePlayer {
  voice = null;
  async ensureContext() {}
  async load(url) { return { url }; }
  play(buffer) { this.voice = { buffer, duration: 60 }; }
  async stop() { if (this.voice) { this.voice = null; await sleep(50); } }
  release() { return this.stop(); }
  position() { return this.voice ? 0 : null; }
  info() { return {}; }
}

function setup() {
  const player = new FakePlayer();
  const runner = new TestRunner({
    patterns: {}, player, assetUrl: (asset) => asset, audioRegions: () => [],
    pixelCanvas: { width: 1, height: 1, ctx: { fillRect() {} } },
  });
  let latest = null;
  // The same order as App.openPos: open, give up when superseded, then play.
  const go = async (target) => {
    latest = target;
    await runner.open(target, {});
    if (latest === target) await runner.start();
  };
  const home = async () => { latest = null; await runner.close(); };
  return { player, runner, go, home };
}

for (const gap of [0, 20, 40, 80]) {
  for (const moves of [2, 3]) {
    test(`moving ${moves} times every ${gap} ms leaves the last audio test running`, async () => {
      const { player, runner, go, home } = setup();
      await go(audioTests[0]);
      const pending = [];
      for (let i = 1; i <= moves; i++) {
        pending.push(go(audioTests[i]));
        if (i < moves) await sleep(gap);
      }
      await Promise.all(pending);
      await sleep(120);
      const last = audioTests[moves];
      assert.equal(runner.test?.id, last.id);
      assert.equal(runner.state, 'Running');
      assert.equal(player.voice?.buffer.url, last.assets[0]);
      await home();
    });
  }

  test(`going home ${gap} ms after a move leaves silence`, async () => {
    const { player, runner, go, home } = setup();
    await go(audioTests[0]);
    const first = go(audioTests[1]);
    await sleep(gap);
    const second = go(audioTests[2]);
    await Promise.all([home(), first, second]);
    await sleep(120);
    assert.equal(runner.state, 'Idle');
    assert.equal(runner.test, null);
    assert.equal(player.voice, null);
  });
}
