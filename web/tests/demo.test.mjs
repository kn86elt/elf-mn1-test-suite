import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ballCenters, camera, clearMotionCache, cycleLook, edgeX, hitAt, layout, motionEvents,
  motionCacheStatsForTest, motionState, refract, renderReference, resolveBallCollisionForTest, SCENE,
  srgbByteToLinear, linearToSrgb, traceBallColor,
  parameterApplies, resizeBall,
} from '../src/demo/scene.js';
import { paramOptions } from '../src/core/catalog.js';
import { fmtValue } from '../src/ui/app.js';
import { advanceSceneTime } from '../src/demo/renderer.js';
import { fragmentShader } from '../src/demo/shader.js';
import { shared } from './helpers.mjs';
import * as sceneApi from '../src/demo/scene.js';
import { readFile } from 'node:fs/promises';
import { buildDemoFixture } from './demo-fixture.mjs';

const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, a + ' != ' + b + ' (tol ' + eps + ')');
const params = (background, extras = {}) => ({ ...SCENE.defaults, background, aa: 1, balls: background === 'wall' ? 2 : SCENE.defaults.balls, ...extras });
const centerAt = (t, background, aspect, floorCells, balls = background === 'wall' ? 2 : SCENE.defaults.balls) => ballCenters(t, background, aspect, floorCells, balls)[0];
const pointPixel = (point, W, H, background) => {
  const { u, v } = camera(W, H, background).project(point);
  return { x: Math.floor(u), y: Math.floor(v), u, v };
};
const pointHit = (point, t, background, W = 64, H = 36) => {
  const { x, y } = pointPixel(point, W, H, background);
  if (x < 0 || x >= W || y < 0 || y >= H) return null;
  return hitAt(x + 0.5, y + 0.5, W, H, t, params(background));
};
const rgbAt = (rgb, x, y, W) => [...rgb.slice((y * W + x) * 3, (y * W + x) * 3 + 3)];

function compareDemoFixture(expected, actual, path = '$') {
  if (path.endsWith('.rgb')) {
    const a = Buffer.from(expected, 'base64'), b = Buffer.from(actual, 'base64');
    assert.equal(a.length, b.length, `${path} byte length`);
    for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= 1, `${path}[${i}]: ${a[i]} != ${b[i]}`);
    return;
  }
  if (typeof expected === 'number') {
    assert.ok(Math.abs(expected - actual) <= 1e-9, `${path}: ${expected} != ${actual}`);
    return;
  }
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${path} must be an array`);
    assert.equal(expected.length, actual.length, `${path} length`);
    expected.forEach((value, i) => compareDemoFixture(value, actual[i], `${path}[${i}]`));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${path} keys`);
    for (const key of Object.keys(expected)) compareDemoFixture(expected[key], actual[key], `${path}.${key}`);
    return;
  }
  assert.equal(actual, expected, path);
}

test('demo fixture matches a fresh render from the current Web M02 reference', async () => {
  const expected = JSON.parse(await readFile(new URL('../../shared/fixtures/demo.json', import.meta.url), 'utf8'));
  compareDemoFixture(expected, buildDemoFixture());
});

test('camera center rays and generalized screen edges match all three backgrounds', () => {
  for (const background of SCENE.backgroundOrder) {
    const view = camera(360, 640, background);
    const ray = view.ray(180, 320);
    const expected = view.target.map((value, i) => value - view.eye[i]);
    const length = Math.hypot(...expected);
    for (let i = 0; i < 3; i++) close(ray[i], expected[i] / length);
  }
  for (const [aspect, y, z, background, expected] of [
    [16 / 9, 0, -0.15, 'room', 0.8007],
    [16 / 9, 0, -1.3, 'wall', 1.4910],
    [16 / 9, 0, -0.40, 'shallow', 0.6427],
    [4 / 3, 0, -0.40, 'shallow', 0.4821],
  ]) close(edgeX(aspect, y, z, background), expected, 5e-4);
});

test('layout exposes reflect, multi, and sweep motion contracts', () => {
  const room = layout('room', 16 / 9, 10);
  const wall = layout('wall', 16 / 9, 10);
  const shallow = layout('shallow', 16 / 9, 10);
  assert.equal(room.motion, 'reflect');
  assert.equal(room.speed, SCENE.ball.nominalSpeed);
  assert.equal(room.turnX, null);
  assert.equal(room.turnTime, null);
  assert.ok(room.bounds.length >= 6);
  assert.equal(wall.motion, 'multi');
  assert.equal(wall.speed, SCENE.ball.nominalSpeed);
  assert.equal(wall.turnX, null);
  assert.equal(wall.turnTime, null);
  assert.equal(wall.gravity, 8 * 0.25 / (1.4 ** 2));
  assert.equal(wall.bounceSpeed, 4 * 0.25 / 1.4);
  assert.equal(shallow.motion, 'sweep');
  assert.equal(shallow.bounds, null);
  assert.equal(shallow.turnX, 0.54);
  assert.equal(SCENE.ball.maxBalls, 32);
  assert.equal(SCENE.defaults.balls, 4);
});

test('shader loops cover 32 balls and stop at the active count while AA stays four samples', () => {
  assert.match(fragmentShader, /uniform vec3 u_balls\[32\];/);
  const ballLoops = fragmentShader.match(/for \(int i = 0; i < 32; i\+\+\) \{\n    if \(i >= u_ball_count\) break;/g) ?? [];
  assert.equal(ballLoops.length, 2);
  assert.match(fragmentShader, /if \(i == ignoreIndex\) continue;/);
  assert.match(fragmentShader, /for \(int i = 0; i < 4; i\+\+\) \{\n    if \(u_aa == 1 && i > 0\) break;/);
});

test('renderer clock caps each frame at 250 ms and applies speed', () => {
  assert.equal(advanceSceneTime(5000, 1), 0.25);
  assert.equal(advanceSceneTime(5000, 2), 0.5);
  assert.equal(advanceSceneTime(100, 2), 0.2);
});

test('layout matches the aspect and floor-cell reference dimensions', () => {
  for (const [aspect, room, wall, shallow] of [
    [1, 0.48, 1.12, 0.32],
    [4 / 3, 0.64, 1.28, 0.48],
    [16 / 9, 0.80, 1.76, 0.64],
    [21 / 9, 1.12, 2.24, 0.80],
  ]) {
    close(layout('room', aspect, 10).Wr, room, 1e-9);
    close(layout('wall', aspect, 10).Bw, wall, 1e-9);
    close(layout('shallow', aspect, 10).Wr, shallow, 1e-9);
  }
  close(layout('room', 16 / 9, 8).Wr, 0.8, 1e-9);
  close(layout('wall', 16 / 9, 8).Bw, 1.8, 1e-9);
  close(layout('shallow', 16 / 9, 8).Wr, 0.6, 1e-9);
  close(layout('room', 4 / 3, 12).Wr, 0.6666666666666666, 1e-9);
  close(layout('wall', 4 / 3, 12).Bw, 1.3333333333333333, 1e-9);
  close(layout('shallow', 4 / 3, 12).Wr, 0.5333333333333333, 1e-9);
  assert.ok(layout('wall', 20, 10).Bw <= 4);
  assert.deepEqual(layout('wall', 16 / 9, 10).floorX, [-4, 4]);
  assert.deepEqual(layout('room', 16 / 9, 10).floorX, [-0.8, 0.8]);
  for (const background of SCENE.backgroundOrder) {
    const scene = layout(background, 16 / 9, 10);
    if (background === 'wall') assert.deepEqual(scene.floorZ, [scene.backZ, scene.zEdge]);
    else assert.deepEqual(scene.floorZ, [scene.backZ, 1]);
    assert.equal(scene.gridOriginZ, scene.backZ);
    close(Math.hypot(...scene.light), 1);
  }
});

test('screen, floor, room front, and spawn boundaries match the motion reference values', () => {
  const references = [
    [1, 0.552603, 0.393014, -0.337641, 0.381542, 0.797644],
    [4 / 3, 0.552603, 0.524019, -0.450188, 0.381542, 0.797644],
    [16 / 9, 0.552603, 0.698692, -0.600251, 0.381542, 0.797644],
    [9 / 16, 0.754217, 0.393014, -0.337641, 0.646160, 1.245484],
    [21 / 9, 0.552603, 0.917033, -0.787829, 0.381542, 0.797644],
  ];
  const h = SCENE.ball.restingHeight;
  for (const [aspect, frontExpected, c0Expected, c1Expected, floorExpected, spawnExpected] of references) {
    const view = camera(aspect, 1, 'room');
    const d = view.fwd.map((value, i) => value - view.halfHeight * view.up[i]);
    let m = [
      view.right[1] * d[2] - view.right[2] * d[1],
      view.right[2] * d[0] - view.right[0] * d[2],
      view.right[0] * d[1] - view.right[1] * d[0],
    ];
    const ml = Math.hypot(...m);
    m = m.map((value) => value / ml);
    if (m[1] < 0) m = m.map((value) => -value);
    const front = view.eye[2] - m[1] * (h - view.eye[1]) / m[2];
    const floor = view.eye[2] + m[1] * view.eye[1] / m[2];
    const c0 = edgeX(aspect, h, 0, 'wall');
    const c1 = edgeX(aspect, h, 1, 'wall') - c0;
    close(front, frontExpected, 1e-6);
    close(c0, c0Expected, 1e-6);
    close(c1, c1Expected, 1e-6);
    close(floor, floorExpected, 1e-6);
    const room = layout('room', aspect, 10);
    close(room.zFront, Math.min(front, SCENE.ball.frontZMax), 1e-9);
    const wall = layout('wall', aspect, 10);
    close(wall.zEdge, floor + 0.05, 1e-9);
    close(wall.ySpawn, spawnExpected, 1e-6);

    for (const z of [-1.2, -0.4, 0.4]) {
      close(camera(aspect, 1, 'wall').project([c0 + c1 * z, h, z]).u, aspect, 1e-6);
    }
    close(camera(aspect, 1, 'room').project([0, h, front]).v, 1, 1e-6);
    close(camera(aspect, 1, 'wall').project([0, 0, floor]).v, 1, 1e-6);
    assert.ok(camera(aspect, 1, 'wall').project([0, spawnExpected, SCENE.ball.spawnZ]).v < 0);
  }
});

test('shallow room chooses a golden-ratio turn period near nominal speed', () => {
  const references = [
    [16 / 9, 1.618033988749895, 2.865337, 0.188460],
    [4 / 3, 1.381966011250105, 2.447290, 0.155274],
    [1, 0.618033988749895, 1.094461, 0.201012],
    [9 / 16, 0.618033988749895, 1.094461, 0.201012],
    [21 / 9, 2.381966011250105, 4.218165, 0.165949],
  ];
  const fractions = [(3 - Math.sqrt(5)) / 2, (Math.sqrt(5) - 1) / 2];
  for (const [aspect, c, turnTime, speed] of references) {
    const scene = layout('shallow', aspect, 10);
    const expectedTurnTime = scene.jumpPeriod * c;
    close(scene.turnTime, expectedTurnTime, 1e-6);
    close(scene.turnTime, turnTime, 1e-6);
    close(scene.speed, speed, 1e-6);
    const targetTurns = scene.turnX / (SCENE.ball.nominalSpeed * scene.jumpPeriod);
    const candidates = [];
    for (let m = 0; m <= Math.ceil(targetTurns) + 1; m++) {
      for (const fraction of fractions) candidates.push(m + fraction);
    }
    candidates.sort((a, b) => a - b);
    const index = candidates.findIndex((candidate) => Math.abs(candidate - c) < 1e-12);
    for (const neighbor of [candidates[index - 1], candidates[index + 1]].filter(Number.isFinite)) {
      const neighborSpeed = scene.turnX / (scene.jumpPeriod * neighbor);
      assert.ok(Math.abs(scene.speed - SCENE.ball.nominalSpeed) <= Math.abs(neighborSpeed - SCENE.ball.nominalSpeed) + 1e-12);
    }
  }
});

test('shallow room wall-hit heights scatter and reference positions stay exact', () => {
  const shallowWide = layout('shallow', 16 / 9, 10);
  const expectedRatios = [0.9442719099991588, 0.4984471899924286, 0.32815729997476445, 0.8792269599528926,
    0.9844718999242905, 0.6438921198889626, 0.13302244983597244, 0.7893370497854886];
  const heights = [];
  for (let k = 0; k < expectedRatios.length; k++) {
    const t = (2 * k + 1) * shallowWide.turnTime;
    const [x, y] = centerAt(t, 'shallow', 16 / 9, 10);
    const u = t / shallowWide.jumpPeriod - Math.floor(t / shallowWide.jumpPeriod);
    const ratio = 4 * u * (1 - u);
    close(ratio, expectedRatios[k], 1e-9);
    close(y, SCENE.ball.restingHeight + shallowWide.jumpHeight * expectedRatios[k], 1e-6);
    close(Math.abs(x), shallowWide.turnX, 1e-9);
    heights.push(ratio);
  }
  // The spec's rounded 0.944 and 0.984 references differ by only 0.04.
  for (let i = 0; i < heights.length; i++) for (let j = i + 1; j < heights.length; j++) {
    assert.ok(Math.abs(heights[i] - heights[j]) >= 0.03);
  }

  for (const [aspect, expected] of [
    [16 / 9, [[-0.275405, 0.465461, -0.4], [0.492768, 0.332004, -0.4]]],
    [9 / 16, [[0.189879, 0.465461, -0.4], [-0.057955, 0.332004, -0.4]]],
  ]) {
    for (const [index, t] of [10, 37.5].entries()) {
      const actual = centerAt(t, 'shallow', aspect, 10);
      for (let axis = 0; axis < 3; axis++) close(actual[axis], expected[index][axis], 1e-6);
    }
  }

  for (const background of SCENE.backgroundOrder) {
    const scene = layout(background, 16 / 9, 10);
    close(centerAt(0, background, 16 / 9, 10)[1], SCENE.ball.restingHeight);
    close(centerAt(scene.jumpPeriod / 2, background, 16 / 9, 10)[1], SCENE.ball.restingHeight + scene.jumpHeight);
    close(centerAt(scene.jumpPeriod, background, 16 / 9, 10)[1], SCENE.ball.restingHeight);
  }
  for (const t of [0, 0.35, 1, 4.2]) {
    close(centerAt(t + 4 * shallowWide.turnTime, 'shallow', 16 / 9, 10)[0],
      centerAt(t, 'shallow', 16 / 9, 10)[0], 1e-9);
    assert.notDeepEqual(centerAt(t + 4 * shallowWide.turnTime, 'shallow', 16 / 9, 10),
      centerAt(t, 'shallow', 16 / 9, 10));
  }
});

test('room reflect motion stays inside its convex bounds and follows the exact references', () => {
  const dt = 0.01, steps = 12000;
  const aspects = [1, 4 / 3, 16 / 9, 21 / 9, 9 / 16];
  for (const aspect of aspects) for (const floorCells of [8, 10, 12]) {
    clearMotionCache();
    const scene = layout('room', aspect, floorCells);
    const events = motionEvents('room', aspect, floorCells, 1, 120);
    const boundaryTimes = events.filter((event) => event.events.some((item) => item.kind === 'boundary')).map((event) => event.t);
    const directions = new Set();
    let eventIndex = 0;
    let previous = centerAt(0, 'room', aspect, floorCells);
    close(previous[0], 0);
    close(previous[1], SCENE.ball.restingHeight);
    close(previous[2], -0.40);
    let minZ = previous[2], maxZ = previous[2], positiveX = false, negativeX = false;
    for (let ms = 1; ms <= steps; ms++) {
      const t = ms * dt, current = centerAt(t, 'room', aspect, floorCells);
      const xz = [current[0], current[2]];
      for (const { n, d } of scene.bounds) assert.ok(n[0] * xz[0] + n[1] * xz[1] <= d + 1e-9);
      assert.ok(current[1] >= SCENE.ball.restingHeight - 1e-9);
      const dx = current[0] - previous[0], dz = current[2] - previous[2];
      const moved = Math.hypot(dx, dz);
      assert.ok(moved <= SCENE.ball.nominalSpeed * dt + 1e-12);
      while (eventIndex < boundaryTimes.length && boundaryTimes[eventIndex] <= t + 1e-12) eventIndex++;
      const crossesBoundary = boundaryTimes[eventIndex - 1] >= t - dt - 1e-12 && boundaryTimes[eventIndex - 1] <= t + 1e-12;
      if (!crossesBoundary) {
        close(moved, SCENE.ball.nominalSpeed * dt, 1e-9);
        const degrees = Math.atan2(dz, dx) * 180 / Math.PI;
        directions.add(Math.round(degrees * 1000) / 1000);
      }
      minZ = Math.min(minZ, current[2]);
      maxZ = Math.max(maxZ, current[2]);
      positiveX ||= current[0] > 0;
      negativeX ||= current[0] < 0;
      previous = current;
    }
    assert.ok(maxZ >= 0.1);
    assert.ok(minZ <= -1.19);
    assert.ok(positiveX && negativeX);
    assert.ok(directions.size >= 4, 'aspect ' + aspect + ', floorCells ' + floorCells + ': ' + directions.size);

    for (const event of events) for (const item of event.events.filter((entry) => entry.kind === 'boundary')) {
      const before = motionState(event.t - 1e-6, 'room', aspect, floorCells, 1)[0];
      const after = motionState(event.t + 1e-6, 'room', aspect, floorCells, 1)[0];
      let expected = [before.wx, before.wz];
      for (const index of item.boundaries) {
        const { n } = scene.bounds[index];
        const outgoing = expected[0] * n[0] + expected[1] * n[1];
        if (outgoing > 0) expected = [expected[0] - 2 * outgoing * n[0], expected[1] - 2 * outgoing * n[1]];
      }
      close(after.wx, expected[0], 1e-9);
      close(after.wz, expected[1], 1e-9);
      close(Math.hypot(after.wx, after.wz), 0.2, 1e-9);
      const at = centerAt(event.t, 'room', aspect, floorCells);
      assert.ok(Math.hypot(after.x - before.x, after.z - before.z) <= 2e-6);
      assert.ok(Math.hypot(at[0] - before.x, at[2] - before.z) <= 2e-6);
    }
  }

  const references = [
    [16 / 9, [[4.256711, 0.291176, -1.2], [10.233315, 0.7, -0.076766], [11.241520, 0.631035, 0.112715]]],
    [4 / 3, [[4.256711, 0.291176, -1.2], [7.894272, 0.54, -0.516362], [13.302222, 0.170074, 0.5]]],
    [1, [[4.256711, 0.291176, -1.2], [5.555228, 0.38, -0.955959], [13.302222, -0.149926, 0.5]]],
  ];
  for (const [aspect, expected] of references) {
    clearMotionCache();
    const events = motionEvents('room', aspect, 10, 1, 14).flatMap((event) => event.events
      .filter((item) => item.kind === 'boundary').map(() => event));
    assert.ok(events.length >= 3);
    for (let i = 0; i < 3; i++) {
      close(events[i].t, expected[i][0], 1e-6);
      close(events[i].centers[0][0], expected[i][1], 1e-6);
      close(events[i].centers[0][2], expected[i][2], 1e-6);
    }
  }
});

test('wall spawn timing, event positions, and centers match the 16:9 and portrait references', () => {
  const expectedSpawns = [
    [16 / 9, { 2: [3.730649], 3: [3.497316, 6.763982], 4: [3.380649, 6.530649, 9.680649] }],
    [9 / 16, { 2: [3.401618], 3: [3.168284, 6.434951], 4: [3.051618, 6.201618, 9.351618] }],
  ];
  for (const [aspect, byCount] of expectedSpawns) for (const [countText, expected] of Object.entries(byCount)) {
    clearMotionCache();
    const events = motionEvents('wall', aspect, 10, Number(countText), 12);
    const spawns = events.flatMap((event) => event.events.filter((item) => item.kind === 'spawn').map(() => event.t));
    assert.equal(spawns.length, expected.length);
    expected.forEach((time, index) => close(spawns[index], time, 1e-6));
  }

  clearMotionCache();
  const aspect = 16 / 9;
  const events = motionEvents('wall', aspect, 10, 2, 10);
  const reference = [
    [1.4, 'floor', 0, [[0.095766, 0.1, -0.663114]]],
    [3.730649, 'spawn', 1, [[0.255191, 0.322858, -1.101133], [-0.589446, 0.797644, -0.8]]],
    [4.256711, 'boundary', 0, [[0.291176, 0.138867, -1.2], [-0.682764, 0.656449, -0.751406]]],
    [4.9, 'floor', 1, [[0.335180, 0.35, -1.079101], [-0.796877, 0.1, -0.691983]]],
    [6.262231, 'boundary', 1, [[0.428362, 0.349272, -0.823086], [-1.038523, 0.126250, -0.566148]]],
  ];
  for (const [time, kind, ballId, centers] of reference) {
    const event = events.find((row) => Math.abs(row.t - time) < 1e-6 && row.events.some((item) => item.kind === kind && item.ballId === ballId));
    assert.ok(event, 'missing ' + kind + ' event for ball ' + ballId + ' at ' + time);
    close(event.t, time, 1e-6);
    assert.equal(event.centers.length, centers.length);
    for (let i = 0; i < centers.length; i++) for (let axis = 0; axis < 3; axis++) close(event.centers[i][axis], centers[i][axis], 1e-6);
  }
  for (const [actual, expected] of [
    [ballCenters(10, 'wall', aspect, 10, 2), [[0.684040, 0.222449, -0.120615], [-0.422007, 0.329592, -0.988931]]],
    [ballCenters(10, 'wall', 9 / 16, 10, 2), [[0.234666, 0.222449, -0.272342], [0.373568, 0.329592, -0.823767]]],
  ]) {
    assert.equal(actual.length, 2);
    for (let i = 0; i < 2; i++) for (let axis = 0; axis < 3; axis++) close(actual[i][axis], expected[i][axis], 1e-6);
  }
  for (const t of [0, 0.5, 1, 2.999]) {
    const centers = ballCenters(t, 'wall', aspect, 10, 4);
    assert.equal(centers.length, 1);
    const u = (t % 1.4) / 1.4;
    close(centers[0][1], SCENE.ball.restingHeight + 0.25 * 4 * u * (1 - u), 1e-9);
  }
});

test('wall balls remain bounded, separated, and at constant horizontal speed for 300 seconds', () => {
  const dt = 0.01;
  for (const aspect of [1, 4 / 3, 16 / 9, 9 / 16]) for (const balls of [1, 2, 3, 4]) {
    clearMotionCache();
    const scene = layout('wall', aspect, 10);
    const events = motionEvents('wall', aspect, 10, balls, 300);
    const kinds = new Set(events.flatMap((event) => event.events.map((item) => item.kind)));
    if (balls >= 2) {
      assert.ok(kinds.has('collision'), 'no ball collision for aspect ' + aspect + ', balls ' + balls);
      assert.ok(kinds.has('exit'), 'no exit for aspect ' + aspect + ', balls ' + balls);
      assert.ok(kinds.has('spawn'), 'no spawn for aspect ' + aspect + ', balls ' + balls);
    }
    for (let ms = 0; ms <= 30000; ms++) {
      const t = ms * dt;
      const states = motionState(t, 'wall', aspect, 10, balls);
      assert.ok(states.length <= balls);
      for (const state of states) {
        close(Math.hypot(state.wx, state.wz), 0.2, 1e-9);
        if (!state.exiting) {
          for (const { n, d } of scene.bounds) assert.ok(n[0] * state.x + n[1] * state.z <= d + 1e-9);
          if (state.z <= scene.zEdge) assert.ok(state.y >= SCENE.ball.restingHeight - 1e-9);
        }
      }
      const active = states.filter((state) => !state.exiting);
      for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
        const a = active[i], b = active[j];
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) >= 2 * SCENE.ball.radius - 1e-9);
      }
    }
  }
});

test('wall scenes with 8, 16, and 32 balls remain bounded and separated', () => {
  const dt = 0.05;
  for (const aspect of [16 / 9, 9 / 16]) for (const balls of [8, 16, 32]) {
    clearMotionCache();
    const scene = layout('wall', aspect, 10);
    const events = motionEvents('wall', aspect, 10, balls, 300);
    const kinds = new Set(events.flatMap((event) => event.events.map((item) => item.kind)));
    assert.ok(kinds.has('collision'));
    assert.ok(kinds.has('exit'));
    assert.ok(kinds.has('spawn'));
    for (let step = 0; step <= 300 / dt; step++) {
      const t = step * dt;
      const states = motionState(t, 'wall', aspect, 10, balls);
      assert.ok(states.length <= balls);
      for (const state of states) {
        close(Math.hypot(state.wx, state.wz), 0.2, 1e-9);
        if (!state.exiting) {
          for (const { n, d } of scene.bounds) assert.ok(n[0] * state.x + n[1] * state.z <= d + 1e-9);
          if (state.z <= scene.zEdge) assert.ok(state.y >= SCENE.ball.restingHeight - 1e-9);
        }
      }
      const active = states.filter((state) => !state.exiting);
      for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
        const a = active[i], b = active[j];
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) >= 2 * SCENE.ball.radius - 1e-9);
      }
    }
  }
});

test('32 wall balls match spawn and center references in wide and portrait scenes', () => {
  for (const [aspect, spawnTimes, t10Count, centers30] of [
    [16 / 9, [1.674399, 1.718149, 3.161899], 13, [[0.259299, 0.269818, -0.208866], [1.176253, 0.344464, -1.183505], [0.188210, 0.173704, -0.422605]]],
    [9 / 16, [1.345368, 2.789118, 2.832868], 12, [[0.677336, 0.336459, -0.984749], [0.162181, 0.303865, -1.132602], [0.287158, 0.346916, -0.190407]]],
  ]) {
    clearMotionCache();
    const scene = layout('wall', aspect, 10);
    const events = motionEvents('wall', aspect, 10, 32, 30);
    const spawns = events.flatMap((event) => event.events.filter((item) => item.kind === 'spawn').map(() => event.t));
    for (let i = 0; i < spawnTimes.length; i++) close(spawns[i], spawnTimes[i], 1e-6);
    assert.equal(ballCenters(10, 'wall', aspect, 10, 32).length, t10Count);
    const centers = ballCenters(30, 'wall', aspect, 10, 32);
    assert.equal(centers.length, 31);
    for (let i = 0; i < 3; i++) for (let axis = 0; axis < 3; axis++) close(centers[i][axis], centers30[i][axis], 1e-6);
    close(Math.sqrt(2 * (scene.ySpawn - SCENE.ball.restingHeight) / scene.gravity), aspect > 1 ? 1.169351 : 1.498382, 1e-6);
  }
});

test('wall timeline prunes old history and can answer an earlier reference time', () => {
  clearMotionCache();
  for (let step = 0; step <= 3600 * 4; step++) ballCenters(step / 4, 'wall', 16 / 9, 10, 32);
  const retained = motionCacheStatsForTest('wall', 16 / 9, 10, 32);
  assert.ok(retained.segments <= 5000, 'retained ' + retained.segments + ' intervals');
  assert.ok(retained.events < 5000, 'retained ' + retained.events + ' events');
  const rewind = ballCenters(10, 'wall', 16 / 9, 10, 32);
  clearMotionCache();
  assert.deepEqual(rewind, ballCenters(10, 'wall', 16 / 9, 10, 32));
});

test('ball collisions preserve horizontal speed and separate in three dimensions', () => {
  clearMotionCache();
  const events = motionEvents('wall', 16 / 9, 10, 2, 300);
  const collision = events.find((event) => event.events.some((item) => item.kind === 'collision'));
  assert.ok(collision);
  const pair = collision.events.find((item) => item.kind === 'collision').ballIds;
  const at = motionState(collision.t, 'wall', 16 / 9, 10, 2);
  const after = motionState(collision.t + 1e-6, 'wall', 16 / 9, 10, 2);
  const a = at.find((state) => state.id === pair[0]), b = at.find((state) => state.id === pair[1]);
  const aa = after.find((state) => state.id === pair[0]), bb = after.find((state) => state.id === pair[1]);
  const n = [b.x - a.x, b.y - a.y, b.z - a.z];
  const length = Math.hypot(...n), normal = n.map((value) => value / length);
  assert.ok(((bb.wx - aa.wx) * normal[0] + (bb.vy - aa.vy) * normal[1] + (bb.wz - aa.wz) * normal[2]) >= -1e-12);
  close(Math.hypot(aa.wx, aa.wz), 0.2, 1e-9);
  close(Math.hypot(bb.wx, bb.wz), 0.2, 1e-9);

  const [lower, upper] = resolveBallCollisionForTest(
    { x: 0, y: 0, z: 0, wx: 0.2, vy: 0.2, wz: 0 },
    { x: 0, y: 0.2, z: 0, wx: 0, vy: -0.2, wz: 0.2 },
  );
  close(lower.vy, -0.2);
  close(upper.vy, 0.2);
  close(Math.hypot(lower.wx, lower.wz), 0.2);
  close(Math.hypot(upper.wx, upper.wz), 0.2);
  assert.ok((upper.vy - lower.vy) > 0);
});

test('motion timelines return identical positions regardless of query order', () => {
  for (const [background, balls] of [['room', 1], ['wall', 3], ['wall', 32]]) {
    clearMotionCache();
    const lateFirst = new Map();
    for (const time of [100, 3, 50]) lateFirst.set(time, ballCenters(time, background, 16 / 9, 10, balls));
    clearMotionCache();
    const earlyFirst = new Map();
    for (const time of [3, 50, 100]) earlyFirst.set(time, ballCenters(time, background, 16 / 9, 10, balls));
    for (const time of [3, 50, 100]) assert.deepEqual(lateFirst.get(time), earlyFirst.get(time));
  }
});

test('projected points resolve to the specified surfaces in each background', () => {
  const W = 64, H = 36, t = 0.35, aspect = W / H;
  assert.equal(pointHit([0, 0, 0], t, 'wall'), 'floor');
  assert.equal(pointHit([0, 0, 0], t, 'room'), 'floor');
  const shallowCenterFloor = pointPixel([0, 0, 0], W, H, 'shallow');
  assert.ok(shallowCenterFloor.u < 0 || shallowCenterFloor.u >= W || shallowCenterFloor.v < 0 || shallowCenterFloor.v >= H);
  assert.equal(pointHit([0, 0, -0.3], t, 'shallow'), 'floor');
  assert.equal(pointHit([0.4, 0, -0.55], t, 'shallow'), 'floor');
  for (const background of SCENE.backgroundOrder) {
    assert.equal(hitAt(W / 2, H - 0.5, W, H, t, params(background)), 'floor');
    assert.equal(pointHit(centerAt(t, background, aspect, 10), t, background), 'ball');
  }
  assert.equal(hitAt(W / 2, 0.5, W, H, t, params('wall')), 'sky');
  assert.equal(hitAt(W / 2, 0.5, W, H, t, params('room')), 'wall');
  assert.equal(hitAt(W / 2, 0.5, W, H, t, params('shallow')), 'wall');
  assert.equal(pointHit([0, 0.45, -1.3], t, 'wall'), 'wall');
  assert.equal(pointHit([0, 0.45, -1.3], t, 'room'), 'wall');
  assert.equal(pointHit([-0.4, 0.3, -0.62], t, 'shallow'), 'wall');
  assert.equal(pointHit([-0.64, 0.3, -0.5], t, 'shallow'), 'wall');
  assert.equal(pointHit([-0.9, 0, -1.0], t, 'wall'), 'floor');
  assert.equal(pointHit([-0.9, 0, -1.0], t, 'room'), 'wall');
  assert.equal(pointHit([1.0, 0.3, -1.3], t, 'wall'), 'wall');
  assert.equal(pointHit([1.0, 0.3, -1.3], t, 'room'), 'wall');
  assert.equal(pointHit([-0.79, 0.45, -0.5], t, 'wall'), 'wall');
  assert.equal(pointHit([-0.79, 0.45, -0.5], t, 'room'), 'wall');
});

test('the public motion API has ballCenters and removes the single-center helpers', () => {
  assert.equal(typeof sceneApi.ballCenters, 'function');
  assert.equal('ballCenter' in sceneApi, false);
  assert.equal('turnX' in sceneApi, false);
  const room = ballCenters(2, 'room', 16 / 9, 10, 4);
  const shallow = ballCenters(2, 'shallow', 16 / 9, 10, 4);
  assert.equal(room.length, 1);
  assert.equal(shallow.length, 1);
});

test('wall projects every live ball and the CPU mirror shows one reflected ball', () => {
  const W = 64, H = 36, aspect = W / H, t = 10;
  const centers = ballCenters(t, 'wall', aspect, 10, 2);
  assert.equal(centers.length, 2);
  for (const center of centers) assert.equal(pointHit(center, t, 'wall', W, H), 'ball');

  const view = camera(W, H, 'wall');
  const q0 = centers[0], q1 = centers[1];
  const normalize3 = (vector) => {
    const size = Math.hypot(...vector);
    return vector.map((value) => value / size);
  };
  const incoming = normalize3(q0.map((value, i) => value - view.eye[i]));
  const towardSecond = normalize3(q1.map((value, i) => value - q0[i]));
  const normal = normalize3(towardSecond.map((value, i) => value - incoming[i]));
  const point = q0.map((value, i) => value + SCENE.ball.radius * normal[i]);
  const params2 = params('wall', { material: 'mirror', balls: 2, shadows: false });
  const params1 = params('wall', { material: 'mirror', balls: 1, shadows: false });
  const reflected = traceBallColor(point, normal, incoming, t, params2, W, H);
  const environmentOnly = traceBallColor(point, normal, incoming, t, params1, W, H);
  assert.ok(reflected.some((value, i) => Math.abs(value - environmentOnly[i]) > 1e-4));
});

test('shallow-room wall shadows move up the back wall and glass casts a thin shadow', () => {
  const W = 640, H = 360, background = 'shallow', scene = layout(background, W / H, 10);
  const t = scene.jumpPeriod / 2;
  const center = centerAt(t, background, W / H, 10);
  const distance = (scene.backZ - center[2]) / -scene.light[2];
  const point = center.map((value, i) => value - scene.light[i] * distance);
  const { x, y } = pointPixel(point, W, H, background);
  const lit = renderReference(W, H, t, params(background, { material: 'matte', shadows: false }));
  const matte = renderReference(W, H, t, params(background, { material: 'matte', shadows: true }));
  const glass = renderReference(W, H, t, params(background, { material: 'glass', shadows: true }));
  const litPixel = rgbAt(lit, x, y, W), mattePixel = rgbAt(matte, x, y, W), glassPixel = rgbAt(glass, x, y, W);
  assert.ok(mattePixel.every((value, i) => value < litPixel[i]), 'back-wall shadow should darken the matte sample');
  assert.ok(glassPixel.every((value, i) => value > mattePixel[i]), 'glass shadow should retain 45% visibility');
});

test('glass refraction matches Snell law and a center ray exits undeviated', () => {
  const normal = [0, 0, 1];
  const straight = refract([0, 0, -1], normal, 1 / 1.5);
  for (let i = 0; i < 3; i++) close(straight[i], [0, 0, -1][i]);
  const angle = Math.PI / 6;
  const incident = [Math.sin(angle), 0, -Math.cos(angle)];
  const transmitted = refract(incident, normal, 1 / 1.5);
  close(Math.hypot(transmitted[0], transmitted[1]), Math.sin(angle) / 1.5);
  const direction = [Math.sin(angle), 0, -Math.cos(angle)];
  const center = [0, 0, 0], radius = SCENE.ball.radius;
  const point = center.map((value, i) => value - direction[i] * radius);
  const surfaceNormal = direction.map((value) => -value);
  const entering = refract(direction, surfaceNormal, 1 / SCENE.materials.glass.ior);
  const distance = -2 * point.reduce((sum, value, i) => sum + value * entering[i], 0);
  const exitPoint = point.map((value, i) => value + entering[i] * distance);
  const exitNormal = exitPoint.map((value) => value / radius);
  const exiting = refract(entering, exitNormal.map((value) => -value), SCENE.materials.glass.ior);
  for (let i = 0; i < 3; i++) close(exiting[i], direction[i], 1e-9);
});

test('the six materials have distinct center pixels and gold is ordered red, green, blue', () => {
  const t = 0.35, W = 64, H = 36, background = 'room';
  const center = centerAt(t, background, W / H, 10);
  const { x, y } = pointPixel(center, W, H, background);
  const colors = SCENE.materialOrder.map((material) => {
    const rgb = renderReference(W, H, t, params(background, { material }));
    return rgbAt(rgb, x, y, W).join(',');
  });
  assert.equal(new Set(colors).size, 6);
  const [red, green, blue] = rgbAt(renderReference(W, H, t, params(background, { material: 'gold' })), x, y, W);
  assert.ok(red > green && green > blue, 'gold center was ' + [red, green, blue].join(','));
});

test('wall checker color uses the active background light and floor-cell origin', () => {
  const W = 64, H = 36, floorCells = 10;
  for (const background of SCENE.backgroundOrder) {
    const scene = layout(background, W / H, floorCells);
    const point = [0.08, 0.56, scene.backZ];
    const { x, y } = pointPixel(point, W, H, background);
    const got = rgbAt(renderReference(W, H, 0.35, params(background, { shadows: false })), x, y, W);
    const cell = SCENE.floor.size / floorCells;
    const k = Math.floor((point[0] - scene.gridOriginX) / cell) + Math.floor(point[1] / cell);
    const bytes = SCENE.colors[k % 2 === 0 ? 'wallLight' : 'wallDark'];
    const intensity = SCENE.lighting.ambient + SCENE.lighting.direct * Math.max(0, scene.light[2]);
    const expected = bytes.map((value) => Math.round(linearToSrgb(srgbByteToLinear(value) * intensity) * 255));
    for (let channel = 0; channel < 3; channel++) assert.ok(Math.abs(got[channel] - expected[channel]) <= 1, background + ' channel ' + channel + ': ' + got[channel] + ' vs ' + expected[channel]);
  }
});

test('catalog order cycles through all 18 looks in both directions', () => {
  const m02 = shared('tests/catalog.json').tests.find((item) => item.id === 'M02');
  assert.deepEqual(m02.constraints.material, ['mirror', 'glass', 'gold', 'checker', 'glossy', 'matte']);
  assert.deepEqual(m02.constraints.background, ['shallow', 'room', 'wall']);
  assert.equal(m02.defaults.background, 'shallow');
  assert.equal(m02.defaults.balls, 4);
  assert.deepEqual(m02.constraints.balls, [1, 2, 3, 4, 6, 8, 12, 16, 24, 32]);
  assert.deepEqual(SCENE.materialOrder, m02.constraints.material);
  assert.deepEqual(SCENE.backgroundOrder, m02.constraints.background);
  let look = { material: 'mirror', background: 'shallow' };
  const sequence = [];
  for (let i = 0; i < 18; i++) {
    sequence.push(look);
    look = cycleLook(look, m02.constraints, 1);
  }
  assert.deepEqual(look, { material: 'mirror', background: 'shallow' });
  assert.equal(new Set(sequence.map((value) => JSON.stringify(value))).size, 18);
  assert.deepEqual(cycleLook({ material: 'mirror', background: 'shallow' }, m02.constraints, 1), { material: 'glass', background: 'shallow' });
  assert.deepEqual(cycleLook({ material: 'matte', background: 'shallow' }, m02.constraints, 1), { material: 'mirror', background: 'room' });
  assert.deepEqual(cycleLook({ material: 'matte', background: 'wall' }, m02.constraints, 1), { material: 'mirror', background: 'shallow' });
  assert.deepEqual(sequence.slice(0, 6).map((value) => value.material), m02.constraints.material);
  assert.deepEqual(sequence.slice(6, 12).map((value) => value.background), Array(6).fill('room'));
  assert.deepEqual(sequence.slice(0, 6).map((value) => value.background), Array(6).fill('shallow'));
  assert.deepEqual(sequence.slice(12).map((value) => value.background), Array(6).fill('wall'));
  assert.deepEqual(cycleLook({ material: 'mirror', background: 'shallow' }, m02.constraints, -1), { material: 'matte', background: 'wall' });
  for (const item of sequence) assert.deepEqual(cycleLook(cycleLook(item, m02.constraints, 1), m02.constraints, -1), item);
});

test('translated parameter labels include glass and shallow room', () => {
  const i18n = shared('i18n/ja.json');
  assert.equal(fmtValue(i18n, 'material', 'glass'), 'ガラス');
  assert.equal(fmtValue(i18n, 'material', 'gold'), '金');
  assert.equal(fmtValue(i18n, 'background', 'shallow'), 'デモ1(跳ねるボール)');
  assert.equal(fmtValue(i18n, 'background', 'room'), 'デモ2(奥行きのある部屋)');
  assert.equal(fmtValue(i18n, 'background', 'wall'), 'デモ3(秩序と混沌)');
  assert.equal(i18n.params.ballSize, 'ボールサイズ調整');
  assert.deepEqual([0.5, 0.95, 1, 1.05, 2].map((size) => fmtValue(i18n, 'ballSize', size)), ['-50%', '-5%', '±0%', '+5%', '+100%']);
  assert.equal(i18n.params.background, '背景'); // D13 has a plain background colour
  assert.deepEqual(i18n.demoParams, { background: 'デモの種類' });
  assert.equal(i18n.params.balls, 'ボールの数');
  assert.equal(i18n.tests.M02.name, 'チェッカーボードデモ');
  assert.match(i18n.tests.M02.guide, /デモ3でボールを増やして/);
  assert.match(i18n.tests.M02.watch, /映り込みや影のちらつき/);
});

test('the demo comes before the material, and each demo has either the number or the size of the balls', () => {
  for (const id of ['M01', 'M02']) {
    const item = shared('tests/catalog.json').tests.find((test) => test.id === id);
    assert.deepEqual(Object.keys(item.constraints).slice(0, 4), ['background', 'material', 'balls', 'ballSize']);
    assert.equal(item.defaults.ballSize, id === 'M01' ? 1.7 : 1);
    for (const background of item.constraints.background) {
      const shown = ['balls', 'ballSize'].filter((name) => parameterApplies(name, background));
      assert.deepEqual(shown, [background === 'wall' ? 'balls' : 'ballSize']);
      assert.ok(parameterApplies('material', background));
    }
  }
});

test('a ball of any size stays in the room and never rises higher than the normal one', () => {
  const options = paramOptions(shared('tests/catalog.json').tests.find((item) => item.id === 'M02'), 'ballSize');
  assert.equal(options.length, 31);
  const sizes = options.filter((size, i) => i % 5 === 0 || size === 1.05);
  for (const aspect of [16 / 9, 4 / 3, 1, 0.5]) for (const floorCells of [8, 10, 12]) for (const background of ['shallow', 'room']) {
    const normal = layout(background, aspect, floorCells);
    for (const ballSize of sizes) {
      const scene = layout(background, aspect, floorCells, ballSize), r = scene.ballRadius;
      close(r, 0.1 * ballSize, 1e-12);
      close(scene.gravity, normal.gravity, 1e-9);
      let lowest = Infinity;
      for (let i = 0; i <= 1200; i++) {
        const [x, y, z] = ballCenters(i * 0.05, background, aspect, floorCells, 4, ballSize)[0];
        assert.ok(Math.abs(x) + r <= scene.Wr + 1e-9 && z - r >= scene.backZ - 1e-9, `${background} ×${ballSize} in the wall`);
        lowest = Math.min(lowest, y);
      }
      assert.ok(lowest >= r - 1e-9 && lowest < r + 0.05, `${background} ×${ballSize} on the floor`);
      const top = 2 * r + scene.jumpHeight;
      if (background === 'shallow') assert.ok(top <= 0.2 + normal.jumpHeight + 1e-9);
      assert.ok(scene.jumpHeight >= 0.12 - 1e-12 && scene.jumpHeight <= normal.jumpHeight);
    }
  }
  assert.deepEqual(layout('wall', 16 / 9, 10, 2), layout('wall', 16 / 9, 10));
});

test('another ball size leaves the ball in place and keeps its direction', () => {
  const sizes = paramOptions(shared('tests/catalog.json').tests.find((item) => item.id === 'M02'), 'ballSize');
  for (const background of ['shallow', 'room']) for (const aspect of [16 / 9, 0.5]) {
    let size = 1, start = null;
    for (let i = 0; i < 240; i++) {
      const t = 0.37 * i, next = sizes[(sizes.indexOf(size) + (Math.floor(i / 30) % 2 ? 30 : 1)) % 31];
      const at = (time, ballSize, from) => ballCenters(time, background, aspect, 10, 4, ballSize, from)[0];
      const after = resizeBall(t, background, aspect, 10, size, next, start);
      if (Math.abs(next - size) < 0.06) {
        // It moves only when the new size would leave it outside: then it goes just inside.
        const before = at(t, size, start), now = at(t, next, after);
        const outside = (layout(background, aspect, 10, next).bounds ?? []).some(({ n, d }) => n[0] * before[0] + n[1] * before[2] > d + 1e-9);
        assert.ok(Math.abs(now[1] - before[1]) < 0.02, `${background} ${size}->${next} height at ${t}: ${before} ${now}`);
        for (const axis of [0, 2]) assert.ok(outside || Math.abs(now[axis] - before[axis]) < (background === 'shallow' ? 0.02 : 1e-9), `${background} ${size}->${next} axis ${axis} at ${t}: ${before} ${now}`);
      }
      const scene = layout(background, aspect, 10, next);
      for (const later of [0, 0.02, 0.3, 2.9]) {
        const [x, y, z] = at(t + later, next, after);
        assert.ok(Math.abs(x) <= scene.Wr - scene.ballRadius + 1e-9 && z >= scene.zBack - 1e-9 && y >= scene.ballRadius - 1e-9, `${background} ×${next} left the room`);
      }
      size = next;
      start = after;
    }
    // Back at the start, the normal motion applies again.
    assert.deepEqual(ballCenters(1, background, aspect, 10, 4, 1.5, start), ballCenters(1, background, aspect, 10, 4, 1.5));
  }
  assert.equal(resizeBall(1, 'wall', 16 / 9, 10, 1, 2), null);
});

test('the speed has steps of 0.25 up to 2', () => {
  for (const id of ['M01', 'M02']) {
    const item = shared('tests/catalog.json').tests.find((test) => test.id === id);
    assert.deepEqual(paramOptions(item, 'speed'), [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
    assert.equal(item.defaults.speed, 1);
  }
});

test('the ball shadow darkens the floor at contact', () => {
  const W = 64, H = 36, background = 'wall', scene = layout(background, W / H, 10);
  const center = centerAt(0, background, W / H, 10);
  const shadowPoint = [
    center[0] - scene.light[0] * center[1] / scene.light[1],
    scene.floorY,
    center[2] - scene.light[2] * center[1] / scene.light[1],
  ];
  const { x, y } = pointPixel(shadowPoint, W, H, background);
  const lit = rgbAt(renderReference(W, H, 0, params(background, { shadows: false })), x, y, W);
  const shadowed = rgbAt(renderReference(W, H, 0, params(background, { shadows: true })), x, y, W);
  assert.ok(shadowed.every((value, i) => value < lit[i]));
});

test('the camera keeps its horizontal field of view in portrait orientation', () => {
  const wide = camera(360, 360), centered = wide.ray(180, 180);
  for (let k = 0; k < 3; k++) close(centered[k], wide.fwd[k]);
  const horizontalAngle = (view, height, u) => {
    const d = view.ray(u, height / 2);
    return Math.atan2(d[0] * view.right[0] + d[1] * view.right[1] + d[2] * view.right[2], d[0] * view.fwd[0] + d[1] * view.fwd[1] + d[2] * view.fwd[2]);
  };
  close(horizontalAngle(camera(360, 640), 640, 0), horizontalAngle(wide, 360, 0));
});
