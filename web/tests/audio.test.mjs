import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWav } from '../src/audio/wav.js';
import { AudioTestPlayer, playbackRegionText, regionAt, regionLabel } from '../src/audio/player.js';
import { AudioView } from '../src/ui/audioview.js';
import { Motion } from '../src/core/runner.js';
import { FrameStats } from '../src/core/stats.js';
import { shared, sharedBytes } from './helpers.mjs';

const ab = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const manifest = shared('assets/manifest.json');

test('every shared WAV parses to 2ch 48 kHz with the manifest frame count', () => {
  for (const e of manifest.assets.filter((a) => a.kind === 'audio')) {
    const w = parseWav(ab(sharedBytes(`assets/${e.path}`)));
    assert.equal(w.sampleRate, 48000, e.path);
    assert.equal(w.channels.length, 2, e.path);
    assert.equal(w.frames, e.audio.frames, e.path);
  }
});

test('A01: left-only region has a silent right channel; A04 peak matches -6 dBFS', () => {
  const regions = shared('fixtures/audio.json').signals.find((s) => s.id === 'a01_lr_1khz').regions;
  const w = parseWav(ab(sharedBytes('assets/audio/a01_lr_1khz.wav')));
  const l = regions[0];
  assert.equal(l.route, 'L');
  let maxL = 0, maxR = 0;
  for (let i = l.start; i < l.end; i++) { maxL = Math.max(maxL, Math.abs(w.channels[0][i])); maxR = Math.max(maxR, Math.abs(w.channels[1][i])); }
  assert.ok(maxL > 0.1);
  assert.equal(maxR, 0);
  const w4 = parseWav(ab(sharedBytes('assets/audio/a04_levels_1khz.wav')));
  const peak = w4.channels[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(Math.abs(20 * Math.log10(peak) - -6) < 0.01);
});

test('malformed WAV is rejected', () => {
  assert.throws(() => parseWav(new ArrayBuffer(8)), /not a WAVE/);
  const good = sharedBytes('assets/audio/a11_sync_beep.wav');
  const bad = Buffer.from(good);
  bad.writeUInt16LE(24, 34); // bitsPerSample
  assert.throws(() => parseWav(ab(bad)), /unsupported WAV format/);
});

test('AudioTestPlayer keeps its current buffer after playback stops', () => {
  const node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {} });
  const player = new AudioTestPlayer();
  player.ctx = {
    currentTime: 0,
    destination: {},
    createBufferSource: node,
    createChannelSplitter: node,
    createChannelMerger: node,
    createGain: () => ({ ...node(), gain: { setValueAtTime() {} } }),
  };
  player.analysis = { splitter: node() };
  const buffer = { duration: 1 };
  player.play(buffer);
  assert.equal(player.currentBuffer(), buffer);
  player.stopNow();
  assert.equal(player.currentBuffer(), buffer);
});

test('region labels follow playback position', () => {
  const regions = shared('fixtures/audio.json').signals.find((s) => s.id === 'a03_pan_steps').regions;
  assert.equal(regionAt(regions, 0.1), null); // lead-in
  assert.equal(regionLabel(regionAt(regions, 0.5)), '500 Hz / パン L');
  assert.equal(regionLabel(regionAt(regions, 1.6)), '（無音）');
  const c = regions.find((r) => r.pan === 0);
  assert.equal(regionLabel(c), '500 Hz / パン C');
  assert.equal(regionLabel({ type: 'tone', freq: 1000, route: 'LR', peakDbfs: -30 }), '1000 Hz / L=R（同相） / -30 dBFS');
});

test('short A09 bursts crossed between display frames remain readable', () => {
  const regions = shared('fixtures/audio.json').signals.find((s) => s.id === 'a09_bursts').regions;
  const currentPosition = 0.315; // the 10 ms burst ended at 0.310 s and is already in the gap
  assert.equal(regionAt(regions, currentPosition).type, 'gap');

  const first = playbackRegionText(regions, currentPosition, 0.295, null, 315);
  assert.equal(first.text, '直近: バースト 2000 Hz / Lのみ');
  assert.deepEqual(first.event, { label: 'バースト 2000 Hz / Lのみ', short: true, until: 1015 });

  const held = playbackRegionText(regions, 0.5, currentPosition, first.event, 500);
  assert.equal(held.text, '直近: バースト 2000 Hz / Lのみ');

  const expired = playbackRegionText(regions, 0.8, 0.5, held.event, 1100);
  assert.equal(expired.text, '（無音）');
});

test('A09 keeps the same headline while a short signal is active and held', () => {
  const regions = shared('fixtures/audio.json').signals.find((s) => s.id === 'a09_bursts').regions;
  const active = playbackRegionText(regions, 0.305, 0.295, null, 305);
  const held = playbackRegionText(regions, 0.315, 0.305, active.event, 315);

  assert.equal(active.text, '直近: バースト 2000 Hz / Lのみ');
  assert.equal(held.text, active.text);
});

test('A09 timeline highlights only the interval at the current playback position', () => {
  const regions = shared('fixtures/audio.json').signals.find((s) => s.id === 'a09_bursts').regions;
  const position = 0.315;
  const currentIndex = regions.findIndex((region) => position * 48000 >= region.start && position * 48000 < region.end);
  assert.ok(currentIndex >= 0);
  const fakeElement = () => {
    const classes = new Set();
    return {
      classes,
      style: {},
      classList: {
        toggle(name, enabled) {
          if (enabled) classes.add(name);
          else classes.delete(name);
        },
      },
    };
  };
  const segments = regions.map(fakeElement);
  const playhead = fakeElement();
  const view = Object.assign(Object.create(AudioView.prototype), {
    regions,
    segmentElements: segments,
    segmentWidths: regions.map(() => 1.5),
    lastPosition: position,
    lastRegionEvent: null,
    duration: regions.at(-1).end / 48000,
    test: { id: 'A09' },
    headline: { textContent: '' },
    time: { textContent: '' },
    playhead,
  });

  const status = { position, duration: view.duration, region: regionLabel(regionAt(regions, position)) };
  view.updateSummary('Running', status, 315);

  const activeIndices = segments.flatMap((segment, index) => segment.classes.has('active') ? [index] : []);
  assert.deepEqual(activeIndices, [currentIndex]);

  assert.equal(playhead.classes.has('on-lit'), false, 'a 10 ms region stays lit under the line');
  view.segmentWidths[currentIndex] = 8;
  view.updateSummary('Running', status, 316);
  assert.equal(playhead.classes.has('on-lit'), true, 'the line is black on a lit region');
  view.updateSummary('Ready', { ...status, position: null, region: null }, 317);
  assert.equal(playhead.classes.has('on-lit'), false, 'the line is lit again after stopping');
});

test('long signal regions return to the silence label immediately after ending', () => {
  const regions = [
    { type: 'tone', start: 0, end: 48000, freq: 1000, route: 'L' },
    { type: 'gap', start: 48000, end: 96000 },
  ];
  const active = playbackRegionText(regions, 0.99, 0.98, null, 990);
  assert.equal(active.text, '1000 Hz / Lのみ');

  const after = playbackRegionText(regions, 1.01, 0.99, active.event, 1010);
  assert.equal(regionAt(regions, 1.01).type, 'gap');
  assert.equal(after.text, '（無音）');
});

test('motion position comes from time, bounces and loops', () => {
  assert.equal(Motion.position(0, 240, 1000, 'bounce'), 0);
  assert.equal(Motion.position(1, 240, 1000, 'bounce'), 240);
  assert.equal(Motion.position(5, 240, 1000, 'bounce'), 800); // 1200 -> reflected
  assert.equal(Motion.position(5, 240, 1000, 'loop'), 200);
});

test('frame stats percentiles and drops', () => {
  const s = new FrameStats();
  let t = 0;
  for (let i = 0; i < 100; i++) { s.tick(t); t += i === 50 ? 50 : 10; }
  const r = s.summary();
  assert.equal(r.p50Ms, 10);
  assert.equal(r.drops, 1);
  assert.equal(r.maxMs, 50);
});
