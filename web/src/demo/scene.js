// DOM-free reference implementation of the M02 analytic ray-traced scene.
// Scene values live here once; shader.js serializes these values into GLSL.

import { clonePlain } from '../core/compat.js';

export const SCENE = Object.freeze({
  camera: {
    eye: {
      wall: [0, 0.42, 1.10],
      room: [0, 0.42, 1.10],
      shallow: [0, 0.30, 0.65],
    },
    target: {
      wall: [0, 0.13, -0.35],
      room: [0, 0.13, -0.35],
      shallow: [0, 0.30, -0.40],
    },
    worldUp: [0, 1, 0],
    fovDegrees: 38,
    portraitHalfFovDegrees: 19,
  },
  light: {
    direction: {
      wall: [-0.45, 0.85, 0.30],
      room: [-0.45, 0.85, 0.30],
      shallow: [-0.35, 0.60, 0.70],
    },
  },
  lighting: { ambient: 0.28, direct: 0.72 },
  floor: { y: 0, gridOriginX: -0.8, size: 1.6, frontZ: 1.0 },
  walls: {
    backZ: { wall: -1.3, room: -1.3, shallow: -0.62 },
    height: { wall: 0.6, room: 1.6, shallow: 1.6 },
  },
  panel: { z: 2.4, xMin: -1.0, xMax: 1.0, yMin: 0.5, yMax: 1.5 },
  ball: {
    radius: 0.10,
    restingHeight: 0.10,
    jumpCurveFactor: 4,
    nominalSpeed: 0.2,
    turnXMax: 3.9,
    frontZMax: 0.5,
    headingDegrees: 70,
    spawnZ: -0.8,
    respawnDelay: 1.0,
    removeY: -1.0,
    maxBalls: 32,
    checkerPeriod: 3,
    checkerAxis: [0.25, 1, 0.15],
    z: -0.40,
    lowestJump: 0.12,
  },
  reflection: { offset: 1e-4, fresnelExponent: 5 },
  color: {
    srgbCutoff: 0.04045,
    linearScale: 12.92,
    srgbScale: 1.055,
    srgbOffset: 0.055,
    srgbGamma: 2.4,
    linearCutoff: 0.0031308,
    linearGamma: 1 / 2.4,
  },
  sky: { gradientStart: 0, gradientEnd: 0.6 },
  surface: { ballDiffuseAmbient: 0.25, ballDiffuseDirect: 0.75 },
  angles: { pi: Math.PI, tau: Math.PI * 2 },
  checker: { longitudeCells: 12, latitudeCells: 6 },
  aaOffsets: [[0, 0], [-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]],
  colors: {
    floorLight: [214, 214, 207],
    floorDark: [43, 44, 49],
    wallLight: [196, 202, 214],
    wallDark: [56, 64, 80],
    panel: [244, 241, 230],
    skyTop: [116, 131, 156],
    skyHorizon: [27, 35, 51],
    skyDown: [18, 21, 28],
    ballRed: [216, 32, 42],
    ballWhite: [242, 242, 242],
    glossy: [47, 111, 208],
    matte: [180, 180, 180],
  },
  materials: {
    mirror: { f0: [0.90, 0.90, 0.90], highlightPower: 800, highlightStrength: 0.9 },
    glass: {
      ior: 1.5,
      fresnelF0: 0.04,
      transmissionTint: [0.94, 0.97, 1.00],
      highlightPower: 800,
      highlightStrength: 1,
      shadowVisibility: 0.45,
    },
    gold: {
      f0: [1.000, 0.710, 0.290],
      reflectionStrength: 0.30,
      baseStrength: 0.45,
      baseAmbient: 0.20,
      baseDirect: 0.80,
      highlightLayers: [[0.9, 12], [1.4, 200]],
    },
    checker: { f0: [0.04, 0.04, 0.04], highlightPower: 60, highlightStrength: 0.35 },
    glossy: { f0: [0.04, 0.04, 0.04], highlightPower: 120, highlightStrength: 0.6 },
    matte: { f0: [0, 0, 0], highlightPower: 0, highlightStrength: 0 },
  },
  defaults: {
    material: 'mirror', background: 'shallow', speed: 1, floorCells: 10,
    shadows: true, resolutionScale: 1, aa: 4, balls: 4, ballSize: 1,
  },
  materialOrder: ['mirror', 'glass', 'gold', 'checker', 'glossy', 'matte'],
  backgroundOrder: ['shallow', 'room', 'wall'],
  far: 1e30,
  directionEpsilon: 1e-12,
});

const TAU = SCENE.angles.tau;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a) => Math.sqrt(dot(a, a));
const normalize = (a) => mul(a, 1 / length(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (lo, hi, x) => {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};

/** The number of balls matters only with many balls, the size only with a single one. */
export function parameterApplies(name, background) {
  if (name === 'balls') return background === 'wall';
  if (name === 'ballSize') return background !== 'wall';
  return true;
}

export function ballRadius(background, ballSize = 1) {
  return background === 'wall' ? SCENE.ball.radius : SCENE.ball.radius * ballSize;
}

/** The top of a larger ball rises no higher than that of the normal one, so it stays on the screen. */
export function jumpHeightFor(normal, radius) {
  return Math.max(Math.min(normal, SCENE.ball.lowestJump), normal - 2 * Math.max(0, radius - SCENE.ball.radius));
}

function requireBackground(background) {
  if (!SCENE.backgroundOrder.includes(background)) throw new RangeError('unknown background: ' + background);
}

export function srgbByteToLinear(value) {
  const c = value / 255;
  const k = SCENE.color;
  return c <= k.srgbCutoff ? c / k.linearScale : ((c + k.srgbOffset) / k.srgbScale) ** k.srgbGamma;
}

function byteColorToLinear(bytes) {
  return bytes.map(srgbByteToLinear);
}

export function linearToSrgb(value) {
  const c = clamp(value, 0, 1);
  const k = SCENE.color;
  return c <= k.linearCutoff ? k.linearScale * c : k.srgbScale * c ** k.linearGamma - k.srgbOffset;
}

const COLORS = Object.fromEntries(Object.entries(SCENE.colors).map(([name, bytes]) => [name, byteColorToLinear(bytes)]));
const CHECKER_AXIS = normalize(SCENE.ball.checkerAxis);

export function camera(W, H, background = 'wall') {
  if (!(W > 0 && H > 0)) throw new RangeError('camera dimensions must be positive');
  requireBackground(background);
  const eye = SCENE.camera.eye[background];
  const target = SCENE.camera.target[background];
  const worldUp = SCENE.camera.worldUp;
  const fwd = normalize(sub(target, eye));
  const right = normalize(cross(fwd, worldUp));
  const up = cross(right, fwd);
  const aspect = W / H;
  const halfHeight = aspect >= 1
    ? Math.tan(SCENE.camera.fovDegrees * Math.PI / 360)
    : Math.tan(SCENE.camera.portraitHalfFovDegrees * Math.PI / 180) / aspect;
  return {
    eye: [...eye], target: [...target], fwd, right, up, aspect, halfHeight,
    ray(u, v) {
      const sx = (2 * u / W - 1) * aspect * halfHeight;
      const sy = (1 - 2 * v / H) * halfHeight;
      return normalize(add(add(fwd, mul(right, sx)), mul(up, sy)));
    },
    project(point) {
      const rel = sub(point, eye);
      const z = dot(rel, fwd);
      const sx = dot(rel, right) / (z * aspect * halfHeight);
      const sy = dot(rel, up) / (z * halfHeight);
      return { u: (sx + 1) * W / 2, v: (1 - sy) * H / 2 };
    },
  };
}

export function edgeX(aspect, y, z, background) {
  if (!(Number.isFinite(aspect) && aspect > 0)) throw new RangeError('aspect must be positive');
  requireBackground(background);
  const view = camera(aspect, 1, background);
  const k = Math.max(aspect, 1) * Math.tan(SCENE.camera.portraitHalfFovDegrees * Math.PI / 180);
  const edgeDirection = add(view.fwd, mul(view.right, k));
  let normal = normalize(cross(edgeDirection, view.up));
  if (dot(normal, view.right) < 0) normal = mul(normal, -1);
  return view.eye[0] + (-normal[1] * (y - view.eye[1]) - normal[2] * (z - view.eye[2])) / normal[0];
}

function screenEdgeCoefficients(aspect, y, background) {
  const c0 = edgeX(aspect, y, 0, background);
  return { c0, c1: edgeX(aspect, y, 1, background) - c0 };
}

function bottomPlaneNormal(view) {
  const direction = sub(view.fwd, mul(view.up, view.halfHeight));
  let normal = normalize(cross(view.right, direction));
  if (normal[1] < 0) normal = mul(normal, -1);
  return normal;
}

function zAtScreenBottom(view, y) {
  const normal = bottomPlaneNormal(view);
  return view.eye[2] - normal[1] * (y - view.eye[1]) / normal[2];
}

function topSpawnHeight(view, z) {
  const direction = add(view.fwd, mul(view.up, view.halfHeight));
  let normal = normalize(cross(view.right, direction));
  if (normal[1] > 0) normal = mul(normal, -1);
  return view.eye[1] + (-(SCENE.ball.radius + 0.02) - normal[2] * (z - view.eye[2])) / normal[1];
}

function reflectedBounds(aspect, restingHeight, background) {
  const { c0, c1 } = screenEdgeCoefficients(aspect, restingHeight, background);
  const scale = Math.hypot(1, c1);
  return {
    c0, c1,
    leftRight: [
      { n: [1 / scale, -c1 / scale], d: c0 / scale },
      { n: [-1 / scale, -c1 / scale], d: c0 / scale },
    ],
  };
}

export function layout(background, aspect, floorCells, ballSize = 1) {
  if (!(Number.isFinite(aspect) && aspect > 0)) throw new RangeError('aspect must be positive');
  if (!(Number.isFinite(floorCells) && floorCells > 0)) throw new RangeError('floorCells must be positive');
  requireBackground(background);
  if (!(Number.isFinite(ballSize) && ballSize > 0)) throw new RangeError('ballSize must be positive');
  const radius = ballRadius(background, ballSize);
  const cell = SCENE.floor.size / floorCells;
  const backZ = SCENE.walls.backZ[background];
  const wallHeight = SCENE.walls.height[background];
  const view = camera(aspect, 1, background);
  let Wr = null, Bw = null;
  if (background === 'wall') {
    Bw = Math.min(4.0, cell * (Math.ceil(edgeX(aspect, 0, backZ, background) / cell) + 1));
  } else {
    const alignZ = background === 'room' ? -0.15 : SCENE.ball.z;
    Wr = cell * Math.max(2, Math.floor(edgeX(aspect, 0, alignZ, background) / cell + 0.5));
    Bw = Wr;
  }
  const normalJump = background === 'shallow' ? 0.40 : 0.25;
  const jumpHeight = jumpHeightFor(normalJump, radius);
  const jumpPeriod = (background === 'shallow' ? 1.4 * Math.sqrt(1.6) : 1.4) * Math.sqrt(jumpHeight / normalJump);
  const gravity = 8 * jumpHeight / (jumpPeriod * jumpPeriod);
  const bounceSpeed = 4 * jumpHeight / jumpPeriod;
  const light = normalize(SCENE.light.direction[background]);
  const floorX = background === 'wall' ? [-4.0, 4.0] : [-Wr, Wr];
  let motion, speed = SCENE.ball.nominalSpeed, turnX = null, turnTime = null;
  let zBack = backZ + radius, zFront = null, zEdge = null, ySpawn = null, bounds = null;

  if (background === 'room') {
    motion = 'reflect';
    const edges = reflectedBounds(aspect, radius, background);
    zFront = Math.min(zAtScreenBottom(view, radius), SCENE.ball.frontZMax);
    const wallX = Wr - radius;
    bounds = [
      { n: [0, -1], d: -zBack },
      { n: [0, 1], d: zFront },
      { n: [1, 0], d: wallX },
      { n: [-1, 0], d: wallX },
      ...edges.leftRight,
    ];
  } else if (background === 'wall') {
    motion = 'multi';
    const edges = reflectedBounds(aspect, SCENE.ball.restingHeight, background);
    zEdge = zAtScreenBottom(view, SCENE.floor.y) + 0.05;
    ySpawn = topSpawnHeight(view, SCENE.ball.spawnZ);
    bounds = [
      { n: [0, -1], d: -zBack },
      ...edges.leftRight,
      { n: [1, 0], d: SCENE.ball.turnXMax },
      { n: [-1, 0], d: SCENE.ball.turnXMax },
    ];
  } else {
    motion = 'sweep';
    turnX = Wr - radius;
    const targetTurns = turnX / (SCENE.ball.nominalSpeed * jumpPeriod);
    const fractions = [(3 - Math.sqrt(5)) / 2, (Math.sqrt(5) - 1) / 2];
    let best = null;
    for (let m = 0; m <= Math.ceil(targetTurns) + 1; m++) for (const fraction of fractions) {
      const c = m + fraction;
      const candidateSpeed = turnX / (jumpPeriod * c);
      const error = Math.abs(candidateSpeed - SCENE.ball.nominalSpeed);
      if (!best || error < best.error - 1e-12 || (Math.abs(error - best.error) <= 1e-12 && c < best.c)) {
        best = { c, error };
      }
    }
    turnTime = jumpPeriod * best.c;
    speed = turnX / turnTime;
  }

  return {
    eye: view.eye,
    target: view.target,
    Wr,
    Bw,
    backZ,
    zBack,
    zFront,
    zEdge,
    ySpawn,
    wallHeight,
    floorX,
    floorZ: background === 'wall' ? [backZ, zEdge] : [backZ, SCENE.floor.frontZ],
    sideWalls: background !== 'wall',
    light,
    jumpHeight,
    jumpPeriod,
    gravity,
    bounceSpeed,
    motion,
    bounds,
    turnX,
    speed,
    turnTime,
    ballRadius: radius,
    floorY: SCENE.floor.y,
    gridOriginX: SCENE.floor.gridOriginX,
    gridOriginZ: backZ,
  };
}

const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
const positiveModulo = (value, modulus) => ((value % modulus) + modulus) % modulus;
const copyBalls = (balls) => balls.map((ball) => ({ ...ball }));

function sweepBallCenter(t, scene, start) {
  const b = SCENE.ball;
  const jumps = (t + (start?.shiftY ?? 0)) / scene.jumpPeriod;
  const u = jumps - Math.floor(jumps);
  const phase = (t + (start?.shiftX ?? 0)) / scene.turnTime;
  const p = phase - 4 * Math.floor(phase / 4);
  const x = p < 1 ? scene.turnX * p : p < 3 ? scene.turnX * (2 - p) : scene.turnX * (p - 4);
  return [x, scene.ballRadius + scene.jumpHeight * b.jumpCurveFactor * u * (1 - u), b.z];
}

function makeRoomBall(scene) {
  const b = SCENE.ball, angle = b.headingDegrees * Math.PI / 180;
  return {
    id: 0, x: 0, y: scene.ballRadius, z: b.z,
    wx: b.nominalSpeed * Math.cos(angle), wz: -b.nominalSpeed * Math.sin(angle),
    vy: scene.bounceSpeed, exiting: false,
  };
}

function spawnState(id, scene, aspect) {
  const b = SCENE.ball;
  const { c0, c1 } = reflectedBounds(aspect, b.restingHeight, 'wall');
  const side = id % 2 === 1 ? -1 : 1;
  const x = side * 0.5 * Math.min(c0 + c1 * b.spawnZ, b.turnXMax);
  const angle = (b.headingDegrees + id * 137.50776405) * Math.PI / 180;
  return {
    id, x, y: scene.ySpawn, z: b.spawnZ,
    wx: b.nominalSpeed * Math.cos(angle), wz: -b.nominalSpeed * Math.sin(angle),
    vy: 0, exiting: false,
  };
}

function timeToHeight(ball, height, gravity) {
  const discriminant = ball.vy * ball.vy + 2 * gravity * (ball.y - height);
  if (discriminant < 0) return Infinity;
  const dt = (ball.vy + Math.sqrt(discriminant)) / gravity;
  return dt >= -1e-12 ? Math.max(0, dt) : Infinity;
}

function timeToBoundary(ball, bounds) {
  const p = [ball.x, ball.z], w = [ball.wx, ball.wz];
  let first = Infinity;
  const indexes = [];
  for (let i = 0; i < bounds.length; i++) {
    const { n, d } = bounds[i], speedOut = dot2(w, n);
    if (speedOut <= 0) continue;
    const dt = Math.max(0, (d - dot2(n, p)) / speedOut);
    if (dt < first - 1e-12) {
      first = dt;
      indexes.length = 0;
      indexes.push(i);
    } else if (Math.abs(dt - first) <= 1e-12) indexes.push(i);
  }
  return Number.isFinite(first) ? { dt: first, indexes } : null;
}

function collisionTime(a, b) {
  const deltaP = [b.x - a.x, b.y - a.y, b.z - a.z];
  const deltaV = [b.wx - a.wx, b.vy - a.vy, b.wz - a.wz];
  const aa = dot(deltaV, deltaV);
  const bb = 2 * dot(deltaP, deltaV);
  const cc = dot(deltaP, deltaP) - (2 * SCENE.ball.radius) ** 2;
  if (aa <= 1e-24 || bb >= 0) return Infinity;
  if (cc <= 0) return dot(deltaP, deltaV) < 0 ? 0 : Infinity;
  const discriminant = bb * bb - 4 * aa * cc;
  if (discriminant < 0) return Infinity;
  const dt = (-bb - Math.sqrt(discriminant)) / (2 * aa);
  return dt >= 0 ? dt : Infinity;
}

/** A ball the new size leaves outside goes back onto the wall and bounces off it. */
function pushInside(ball, bounds) {
  for (let pass = 0; pass < 2; pass++) for (const { n, d } of bounds) {
    const outside = dot2(n, [ball.x, ball.z]) - d;
    if (outside <= 0) continue;
    ball.x -= n[0] * outside;
    ball.z -= n[1] * outside;
    const outward = ball.wx * n[0] + ball.wz * n[1];
    if (outward > 0) { ball.wx -= 2 * outward * n[0]; ball.wz -= 2 * outward * n[1]; }
  }
  return ball;
}

/** start: what resizeBall returned, to go on from there instead of from time 0. */
function makeTimeline(background, aspect, floorCells, balls, ballSize, start) {
  const scene = layout(background, aspect, floorCells, ballSize);
  const state = {
    background, aspect, floorCells, balls, scene,
    currentT: start?.t ?? 0,
    coveredUntil: start?.t ?? 0,
    current: [start ? pushInside({ ...start.ball }, scene.bounds) : makeRoomBall(scene)],
    segments: [],
    events: [],
    scheduled: [],
    nextId: 1,
  };
  if (background === 'wall') {
    const fall = Math.sqrt(2 * (scene.ySpawn - SCENE.ball.restingHeight) / scene.gravity);
    for (let id = 1; id < balls; id++) {
      const step = Math.min(3, 24 / balls);
      const target = id * scene.jumpPeriod / balls;
      const time = step * id + positiveModulo(target - (step * id + fall), scene.jumpPeriod);
      state.scheduled.push({ t: time, id });
    }
    state.nextId = balls;
  }
  state.scheduled.sort((a, b) => a.t - b.t || a.id - b.id);
  return state;
}

function nextTimelineEvents(state) {
  const { current, scene, background, scheduled } = state;
  const candidates = [];
  const add = (dt, event) => { if (Number.isFinite(dt) && dt >= 0) candidates.push({ dt, ...event }); };
  for (const spawn of scheduled) add(spawn.t - state.currentT, { type: 'spawn', id: spawn.id });
  for (const ball of current) {
    if (ball.exiting) {
      add(timeToHeight(ball, SCENE.ball.removeY, scene.gravity), { type: 'remove', id: ball.id });
      continue;
    }
    const boundary = timeToBoundary(ball, scene.bounds);
    if (boundary) add(boundary.dt, { type: 'boundary', id: ball.id, indexes: boundary.indexes });
    add(timeToHeight(ball, scene.ballRadius, scene.gravity), { type: 'floor', id: ball.id });
  }
  if (background === 'wall') {
    const active = current.filter((ball) => !ball.exiting).sort((a, b) => a.id - b.id);
    for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
      add(collisionTime(active[i], active[j]), { type: 'collision', a: active[i].id, b: active[j].id });
    }
  }
  if (!candidates.length) return null;
  const dt = Math.min(...candidates.map((candidate) => candidate.dt));
  return { dt, events: candidates.filter((candidate) => Math.abs(candidate.dt - dt) <= 1e-12) };
}

function advanceBalls(balls, dt, gravity) {
  for (const ball of balls) {
    ball.x += ball.wx * dt;
    ball.z += ball.wz * dt;
    ball.y += ball.vy * dt - 0.5 * gravity * dt * dt;
    ball.vy -= gravity * dt;
  }
}

function reflectAtBoundaries(ball, indexes, bounds) {
  for (const index of indexes) {
    const { n, d } = bounds[index];
    const correction = d - dot2(n, [ball.x, ball.z]);
    ball.x += n[0] * correction;
    ball.z += n[1] * correction;
  }
  for (const index of indexes) {
    const n = bounds[index].n;
    const outward = ball.wx * n[0] + ball.wz * n[1];
    if (outward > 0) {
      ball.wx -= 2 * outward * n[0];
      ball.wz -= 2 * outward * n[1];
    }
  }
}

function resolveCollision(a, b) {
  const delta = [b.x - a.x, b.y - a.y, b.z - a.z];
  const distance = length(delta);
  if (distance <= 1e-12) return;
  const n = mul(delta, 1 / distance);
  const horizontalLength = Math.hypot(n[0], n[2]);
  if (horizontalLength > 1e-9) {
    const nh = [n[0] / horizontalLength, n[2] / horizontalLength];
    const aOut = a.wx * nh[0] + a.wz * nh[1];
    if (aOut > 0) { a.wx -= 2 * aOut * nh[0]; a.wz -= 2 * aOut * nh[1]; }
    const bOut = b.wx * -nh[0] + b.wz * -nh[1];
    if (bOut > 0) { b.wx += 2 * bOut * nh[0]; b.wz += 2 * bOut * nh[1]; }
  }
  if (a.vy * n[1] > 0) a.vy = -a.vy;
  if (b.vy * -n[1] > 0) b.vy = -b.vy;
}

export function resolveBallCollisionForTest(a, b) {
  const first = { ...a }, second = { ...b };
  resolveCollision(first, second);
  return [first, second];
}

function centersOf(balls) {
  return balls.slice().sort((a, b) => a.id - b.id).map(({ x, y, z }) => [x, y, z]);
}

function extendTimeline(state, untilT) {
  const { scene, background } = state;
  const gravity = scene.gravity;
  if (untilT <= state.coveredUntil + 1e-12) return;
  const setInterval = (end) => {
    const last = state.segments[state.segments.length - 1];
    if (last && Math.abs(last.start - state.currentT) <= 1e-12) {
      last.end = end;
    } else {
      state.segments.push({ start: state.currentT, end, balls: copyBalls(state.current) });
    }
  };
  let guard = 0;
  const maxEvents = 1000 + 2000 * Math.ceil(untilT - state.currentT);
  while (state.currentT < untilT - 1e-12) {
    if (++guard > maxEvents) throw new Error('motion timeline did not converge');
    const next = nextTimelineEvents(state);
    if (!next || next.dt > untilT - state.currentT) {
      setInterval(untilT);
      state.coveredUntil = untilT;
      break;
    }

    const eventTime = state.currentT + next.dt;
    if (next.dt > 0 || !state.segments.length || Math.abs(state.segments.at(-1).start - state.currentT) > 1e-12) setInterval(eventTime);
    else state.segments.at(-1).end = eventTime;
    advanceBalls(state.current, next.dt, gravity);
    state.currentT = eventTime;
    state.coveredUntil = eventTime;
    const group = next.events;
    const emitted = [];
    const find = (id) => state.current.find((ball) => ball.id === id);

    for (const event of group.filter((item) => item.type === 'spawn').sort((a, b) => a.id - b.id)) {
      const scheduledIndex = state.scheduled.findIndex((item) => item.id === event.id && Math.abs(item.t - eventTime) <= 1e-12);
      if (scheduledIndex >= 0) state.scheduled.splice(scheduledIndex, 1);
      const candidate = spawnState(event.id, scene, state.aspect);
      const overlaps = state.current.some((ball) => {
        const dx = candidate.x - ball.x, dy = candidate.y - ball.y, dz = candidate.z - ball.z;
        return dx * dx + dy * dy + dz * dz <= (2 * SCENE.ball.radius + 0.01) ** 2;
      });
      if (overlaps || state.current.length >= state.balls) {
        state.scheduled.push({ t: eventTime + 0.1, id: event.id });
        state.scheduled.sort((a, b) => a.t - b.t || a.id - b.id);
        emitted.push({ kind: 'spawn-delayed', ballId: event.id });
      } else {
        state.current.push(candidate);
        state.nextId = Math.max(state.nextId, event.id + 1);
        emitted.push({ kind: 'spawn', ballId: event.id });
      }
    }
    for (const event of group.filter((item) => item.type === 'floor').sort((a, b) => a.id - b.id)) {
      const ball = find(event.id);
      if (!ball || ball.exiting) continue;
      ball.y = scene.ballRadius;
      if (background === 'wall' && ball.z > scene.zEdge) {
        ball.exiting = true;
        emitted.push({ kind: 'exit', ballId: ball.id });
      } else {
        ball.vy = scene.bounceSpeed;
        emitted.push({ kind: 'floor', ballId: ball.id });
      }
    }
    for (const event of group.filter((item) => item.type === 'boundary').sort((a, b) => a.id - b.id)) {
      const ball = find(event.id);
      if (!ball || ball.exiting) continue;
      reflectAtBoundaries(ball, event.indexes, scene.bounds);
      emitted.push({ kind: 'boundary', ballId: ball.id, boundaries: event.indexes });
    }
    for (const event of group.filter((item) => item.type === 'collision').sort((a, b) => a.a - b.a || a.b - b.b)) {
      const a = find(event.a), b = find(event.b);
      if (!a || !b || a.exiting || b.exiting) continue;
      resolveCollision(a, b);
      emitted.push({ kind: 'collision', ballIds: [event.a, event.b] });
    }
    for (const event of group.filter((item) => item.type === 'remove').sort((a, b) => a.id - b.id)) {
      const index = state.current.findIndex((ball) => ball.id === event.id);
      if (index < 0 || !state.current[index].exiting) continue;
      state.current.splice(index, 1);
      const id = state.nextId++;
      state.scheduled.push({ t: eventTime + SCENE.ball.respawnDelay, id });
      state.scheduled.sort((a, b) => a.t - b.t || a.id - b.id);
      emitted.push({ kind: 'remove', ballId: event.id });
    }
    if (emitted.length) state.events.push({ t: eventTime, events: emitted, centers: centersOf(state.current) });
  }
}

const timelineCache = new Map();
const rewindTimelineCache = new Map();
const testTimelineCache = new Map();

function timelineKey(background, aspect, floorCells, balls, ballSize, start) {
  return [background, aspect, background === 'room' ? floorCells : '-', background === 'wall' ? balls : '-',
    background === 'wall' ? '-' : ballSize, start?.id ?? '-'].join('|');
}

function cachedTimeline(cache, key, background, aspect, floorCells, balls, ballSize, start) {
  let state = cache.get(key);
  if (!state) {
    state = makeTimeline(background, aspect, floorCells, balls, ballSize, start);
    cache.set(key, state);
    if (cache.size > 8) cache.delete(cache.keys().next().value);
  }
  return state;
}

function pruneTimeline(state) {
  const cutoff = Math.max(0, state.currentT - 60);
  let first = 0;
  while (first < state.segments.length && state.segments[first].end < cutoff) first++;
  if (first) state.segments.splice(0, first);
  first = 0;
  while (first < state.events.length && state.events[first].t < cutoff) first++;
  if (first) state.events.splice(0, first);
}

function statesAt(state, t) {
  if (Math.abs(t - state.currentT) <= 1e-12) return copyBalls(state.current);
  let low = 0, high = state.segments.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (state.segments[middle].start <= t) low = middle + 1;
    else high = middle;
  }
  const segment = state.segments[Math.max(0, low - 1)];
  if (!segment || t > segment.end + 1e-12) return copyBalls(state.current);
  const dt = Math.max(0, t - segment.start);
  return segment.balls.map((ball) => ({
    ...ball,
    x: ball.x + ball.wx * dt,
    z: ball.z + ball.wz * dt,
    y: ball.y + ball.vy * dt - 0.5 * state.scene.gravity * dt * dt,
    vy: ball.vy - state.scene.gravity * dt,
  }));
}

function centersAt(state, t) {
  return centersOf(statesAt(state, t));
}

/** A start is of use only for its own demo and not before its own time. */
const usableStart = (start, background, time) => (start && start.background === background && time >= start.t ? start : null);

let startCount = 0;

/**
 * Another ball size at time t: the ball stays where it is and goes on in the same direction.
 * Returns the start to hand to ballCenters from then on.
 */
export function resizeBall(t, background, aspect, floorCells, fromSize, toSize, start = null) {
  if (background === 'wall') return null; // the size does not apply
  const time = Math.max(0, t);
  const before = usableStart(start, background, time);
  const from = layout(background, aspect, floorCells, fromSize), to = layout(background, aspect, floorCells, toSize);
  if (from.motion === 'sweep') {
    return {
      background, t: time,
      shiftX: (time + (before?.shiftX ?? 0)) * to.turnTime / from.turnTime - time,
      shiftY: (time + (before?.shiftY ?? 0)) * to.jumpPeriod / from.jumpPeriod - time,
    };
  }
  const ball = statesAt(timelineAt(time, background, aspect, floorCells, 1, fromSize, before), time)[0];
  ball.y = to.ballRadius + (ball.y - from.ballRadius) * to.jumpHeight / from.jumpHeight;
  ball.vy *= to.bounceSpeed / from.bounceSpeed;
  return { background, t: time, id: ++startCount, ball: pushInside(ball, to.bounds) };
}

export function ballCenters(t, background, aspect, floorCells, balls = SCENE.defaults.balls, ballSize = 1, start = null) {
  const time = Math.max(0, t);
  const from = usableStart(start, background, time);
  if (background === 'shallow') return [sweepBallCenter(time, layout(background, aspect, floorCells, ballSize), from)];
  const count = Math.max(1, Math.min(SCENE.ball.maxBalls, Math.floor(balls ?? SCENE.defaults.balls)));
  return centersAt(timelineAt(time, background, aspect, floorCells, count, ballSize, from), time);
}

function timelineAt(time, background, aspect, floorCells, count, ballSize, start) {
  const key = timelineKey(background, aspect, floorCells, count, ballSize, start);
  let state = cachedTimeline(timelineCache, key, background, aspect, floorCells, count, ballSize, start);
  const oldest = state.segments[0]?.start ?? state.currentT;
  if (time < oldest - 1e-12) {
    state = cachedTimeline(rewindTimelineCache, key, background, aspect, floorCells, count, ballSize, start);
    const rewindOldest = state.segments[0]?.start ?? state.currentT;
    if (time < rewindOldest - 1e-12) {
      state = makeTimeline(background, aspect, floorCells, count, ballSize, start);
      rewindTimelineCache.set(key, state);
    }
  }
  extendTimeline(state, time);
  pruneTimeline(state);
  return state;
}

export function motionEvents(background, aspect, floorCells, balls, untilT, ballSize = 1) {
  if (background === 'shallow') return [];
  const count = Math.max(1, Math.min(SCENE.ball.maxBalls, Math.floor(balls ?? SCENE.defaults.balls)));
  const state = cachedTimeline(testTimelineCache, timelineKey(background, aspect, floorCells, count, ballSize), background, aspect, floorCells, count, ballSize);
  extendTimeline(state, Math.max(0, untilT));
  return state.events.map((event) => clonePlain(event));
}

export function motionState(t, background, aspect, floorCells, balls = SCENE.defaults.balls, ballSize = 1) {
  if (background === 'shallow') return [];
  const count = Math.max(1, Math.min(SCENE.ball.maxBalls, Math.floor(balls ?? SCENE.defaults.balls)));
  const time = Math.max(0, t);
  const state = cachedTimeline(testTimelineCache, timelineKey(background, aspect, floorCells, count, ballSize), background, aspect, floorCells, count, ballSize);
  extendTimeline(state, time);
  return statesAt(state, time).sort((a, b) => a.id - b.id);
}

export function clearMotionCache() {
  timelineCache.clear();
  rewindTimelineCache.clear();
  testTimelineCache.clear();
}

export function motionCacheStatsForTest(background, aspect, floorCells, balls = SCENE.defaults.balls, ballSize = 1) {
  const count = Math.max(1, Math.min(SCENE.ball.maxBalls, Math.floor(balls ?? SCENE.defaults.balls)));
  const state = timelineCache.get(timelineKey(background, aspect, floorCells, count, ballSize));
  return { segments: state?.segments.length ?? 0, events: state?.events.length ?? 0 };
}

function sphereDistance(origin, direction, center, radius) {
  const q = sub(origin, center);
  const b = dot(q, direction);
  const disc = b * b - (dot(q, q) - radius ** 2);
  if (disc < 0) return SCENE.far;
  const root = Math.sqrt(disc);
  const near = -b - root;
  const far = -b + root;
  if (near > 0) return near;
  if (far > 0) return far;
  return SCENE.far;
}

function floorHit(origin, direction, scene) {
  if (Math.abs(direction[1]) <= SCENE.directionEpsilon) return null;
  const t = (scene.floorY - origin[1]) / direction[1];
  if (t <= 0) return null;
  const p = add(origin, mul(direction, t));
  if (p[0] < scene.floorX[0] || p[0] > scene.floorX[1] || p[2] < scene.floorZ[0] || p[2] > scene.floorZ[1]) return null;
  return { kind: 'floor', t, point: p, normal: [0, 1, 0] };
}

function wallHit(origin, direction, scene) {
  const hits = [];
  if (direction[2] < 0) {
    const t = (scene.backZ - origin[2]) / direction[2];
    if (t > 0) {
      const p = add(origin, mul(direction, t));
      if (p[0] >= -scene.Bw && p[0] <= scene.Bw && p[1] >= scene.floorY && p[1] <= scene.wallHeight) {
        hits.push({ kind: 'wall', face: 'back', t, point: p, normal: [0, 0, 1] });
      }
    }
  }
  if (scene.sideWalls && direction[0] < 0) {
    const t = (-scene.Wr - origin[0]) / direction[0];
    if (t > 0) {
      const p = add(origin, mul(direction, t));
      if (p[1] >= scene.floorY && p[1] <= scene.wallHeight && p[2] >= scene.floorZ[0] && p[2] <= scene.floorZ[1]) {
        hits.push({ kind: 'wall', face: 'left', t, point: p, normal: [1, 0, 0] });
      }
    }
  }
  if (scene.sideWalls && direction[0] > 0) {
    const t = (scene.Wr - origin[0]) / direction[0];
    if (t > 0) {
      const p = add(origin, mul(direction, t));
      if (p[1] >= scene.floorY && p[1] <= scene.wallHeight && p[2] >= scene.floorZ[0] && p[2] <= scene.floorZ[1]) {
        hits.push({ kind: 'wall', face: 'right', t, point: p, normal: [-1, 0, 0] });
      }
    }
  }
  return hits;
}

function panelHit(origin, direction) {
  const panel = SCENE.panel;
  if (direction[2] <= 0) return null;
  const t = (panel.z - origin[2]) / direction[2];
  if (t <= 0) return null;
  const point = add(origin, mul(direction, t));
  if (point[0] < panel.xMin || point[0] > panel.xMax || point[1] < panel.yMin || point[1] > panel.yMax) return null;
  return { kind: 'panel', t, point, normal: [0, 0, -1] };
}

// Candidate order is the required tie order: floor, back, left, right, panel.
function environmentHit(origin, direction, scene) {
  let best = { kind: 'sky', t: SCENE.far, point: null, normal: null };
  const candidates = [floorHit(origin, direction, scene), ...wallHit(origin, direction, scene), panelHit(origin, direction)];
  for (const hit of candidates) if (hit && hit.t < best.t) best = hit;
  return best;
}

function shadowVisibility(point, normal, centers, params, scene) {
  if (!params.shadows) return 1;
  const start = add(point, mul(normal, SCENE.reflection.offset));
  if (!centers.some((center) => sphereDistance(start, scene.light, center, scene.ballRadius) < SCENE.far)) return 1;
  return params.material === 'glass' ? SCENE.materials.glass.shadowVisibility : 0;
}

function floorColor(hit, centers, params, scene) {
  const cell = SCENE.floor.size / params.floorCells;
  const k = Math.floor((hit.point[0] - scene.gridOriginX) / cell) + Math.floor((hit.point[2] - scene.gridOriginZ) / cell);
  const albedo = COLORS[k % 2 === 0 ? 'floorLight' : 'floorDark'];
  const vis = shadowVisibility(hit.point, hit.normal, centers, params, scene);
  const intensity = SCENE.lighting.ambient + SCENE.lighting.direct * Math.max(0, dot(hit.normal, scene.light)) * vis;
  return mul(albedo, intensity);
}

function wallColor(hit, centers, params, scene) {
  const cell = SCENE.floor.size / params.floorCells;
  const along = hit.face === 'back' ? hit.point[0] - scene.gridOriginX : hit.point[2] - scene.gridOriginZ;
  const k = Math.floor(along / cell) + Math.floor(hit.point[1] / cell);
  const albedo = COLORS[k % 2 === 0 ? 'wallLight' : 'wallDark'];
  const vis = shadowVisibility(hit.point, hit.normal, centers, params, scene);
  const intensity = SCENE.lighting.ambient + SCENE.lighting.direct * Math.max(0, dot(hit.normal, scene.light)) * vis;
  return mul(albedo, intensity);
}

function skyColor(direction) {
  if (direction[1] >= 0) {
    const amount = smoothstep(SCENE.sky.gradientStart, SCENE.sky.gradientEnd, direction[1]);
    const a = COLORS.skyTop, b = COLORS.skyHorizon;
    return a.map((v, i) => mix(v, b[i], amount));
  }
  return COLORS.skyDown;
}

function environmentColor(origin, direction, centers, params, scene) {
  const hit = environmentHit(origin, direction, scene);
  if (hit.kind === 'floor') return floorColor(hit, centers, params, scene);
  if (hit.kind === 'wall') return wallColor(hit, centers, params, scene);
  if (hit.kind === 'panel') return COLORS.panel;
  return skyColor(direction);
}

function rotateAroundAxis(vector, axis, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return add(add(mul(vector, c), mul(cross(axis, vector), s)), mul(axis, dot(axis, vector) * (1 - c)));
}

function checkerAlbedo(point, center, t, radius) {
  const b = SCENE.ball;
  const phase = TAU * t / b.checkerPeriod;
  const q = mul(sub(point, center), 1 / radius);
  const rotated = rotateAroundAxis(q, CHECKER_AXIS, -phase);
  const lon = Math.atan2(rotated[2], rotated[0]);
  const lat = Math.asin(clamp(rotated[1], -1, 1));
  const i = Math.floor((lon + SCENE.angles.pi) / TAU * SCENE.checker.longitudeCells);
  const j = Math.floor((lat + SCENE.angles.pi / 2) / SCENE.angles.pi * SCENE.checker.latitudeCells);
  return COLORS[(i + j) % 2 === 0 ? 'ballRed' : 'ballWhite'];
}

const reflect = (direction, normal) => sub(direction, mul(normal, 2 * dot(direction, normal)));

export function refract(direction, normal, eta) {
  const cosi = -dot(direction, normal);
  const k = 1 - eta * eta * (1 - cosi * cosi);
  if (k < 0) return reflect(direction, normal);
  return normalize(add(mul(direction, eta), mul(normal, eta * cosi - Math.sqrt(k))));
}

function ballColor(point, normal, incoming, ballIndex, t, params, scene, centers, depth) {
  const name = params.material;
  const material = SCENE.materials[name];
  const center = centers[ballIndex];
  const reflected = reflect(incoming, normal);
  const reflectedOrigin = add(point, mul(normal, SCENE.reflection.offset));
  const reflectedColor = depth === 0
    ? traceRay(reflectedOrigin, reflected, t, params, scene, centers, 1, ballIndex).color
    : environmentColor(reflectedOrigin, reflected, centers, params, scene);
  if (name === 'glass') {
    const glass = SCENE.materials.glass;
    const cosTheta = Math.max(0, -dot(incoming, normal));
    const fresnel = glass.fresnelF0 + (1 - glass.fresnelF0) * (1 - cosTheta) ** SCENE.reflection.fresnelExponent;
    const entering = refract(incoming, normal, 1 / glass.ior);
    const distance = -2 * dot(sub(point, center), entering);
    const exitPoint = add(point, mul(entering, distance));
    const exitNormal = mul(sub(exitPoint, center), 1 / scene.ballRadius);
    const exiting = refract(entering, mul(exitNormal, -1), glass.ior);
    const transmittedOrigin = add(exitPoint, mul(exiting, SCENE.reflection.offset));
    const transmittedColor = depth === 0
      ? traceRay(transmittedOrigin, exiting, t, params, scene, centers, 1, ballIndex).color
      : environmentColor(transmittedOrigin, exiting, centers, params, scene);
    const highlight = Math.max(0, dot(reflected, scene.light)) ** glass.highlightPower * glass.highlightStrength;
    return transmittedColor.map((value, i) => fresnel * reflectedColor[i] + (1 - fresnel) * value * glass.transmissionTint[i] + highlight);
  }
  if (name === 'gold') {
    const gold = SCENE.materials.gold;
    const cosTheta = Math.max(0, -dot(incoming, normal));
    const fresnelPower = (1 - cosTheta) ** SCENE.reflection.fresnelExponent;
    const fresnel = gold.f0.map((value) => value + (1 - value) * fresnelPower);
    const diffuse = Math.max(0, dot(normal, scene.light));
    const [wide, sharp] = gold.highlightLayers;
    const specular = wide[0] * Math.max(0, dot(reflected, scene.light)) ** wide[1]
      + sharp[0] * Math.max(0, dot(reflected, scene.light)) ** sharp[1];
    return fresnel.map((value, i) => gold.reflectionStrength * value * reflectedColor[i]
      + gold.baseStrength * gold.f0[i] * (gold.baseAmbient + gold.baseDirect * diffuse)
      + gold.f0[i] * specular);
  }
  const cosTheta = Math.max(0, -dot(incoming, normal));
  const fresnelPower = (1 - cosTheta) ** SCENE.reflection.fresnelExponent;
  const fresnel = material.f0.map((value) => value + (1 - value) * fresnelPower);
  const diffuse = Math.max(0, dot(normal, scene.light));
  let albedo = null;
  if (name === 'checker') albedo = checkerAlbedo(point, center, t, scene.ballRadius);
  else if (name === 'glossy') albedo = COLORS.glossy;
  else if (name === 'matte') albedo = COLORS.matte;
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (albedo) out[i] += albedo[i] * (SCENE.surface.ballDiffuseAmbient + SCENE.surface.ballDiffuseDirect * diffuse);
    if (name !== 'matte') out[i] += fresnel[i] * reflectedColor[i];
    if (material.highlightPower > 0) {
      const highlight = Math.max(0, dot(reflected, scene.light)) ** material.highlightPower * material.highlightStrength;
      if (name === 'mirror') out[i] += highlight;
      else if (name !== 'matte') out[i] += highlight;
    }
  }
  return out;
}

function traceRay(origin, direction, t, params, scene, centers, depth = 0, ignoreIndex = -1) {
  const env = environmentHit(origin, direction, scene);
  let ballT = SCENE.far, ballIndex = -1;
  for (let i = 0; i < centers.length; i++) {
    if (i === ignoreIndex) continue;
    const distance = sphereDistance(origin, direction, centers[i], scene.ballRadius);
    if (distance < ballT) { ballT = distance; ballIndex = i; }
  }
  if (ballT < env.t) {
    const point = add(origin, mul(direction, ballT));
    const normal = normalize(sub(point, centers[ballIndex]));
    return { kind: 'ball', color: ballColor(point, normal, direction, ballIndex, t, params, scene, centers, depth) };
  }
  if (env.kind === 'floor') return { kind: 'floor', color: floorColor(env, centers, params, scene) };
  if (env.kind === 'wall') return { kind: 'wall', color: wallColor(env, centers, params, scene) };
  if (env.kind === 'panel') return { kind: 'panel', color: COLORS.panel };
  return { kind: 'sky', color: skyColor(direction) };
}

export function traceBallColor(point, normal, incoming, t, params = {}, W = 64, H = 36) {
  const p = { ...SCENE.defaults, ...params };
  const scene = layout(p.background, W / H, p.floorCells, p.ballSize);
  const centers = ballCenters(t, p.background, W / H, p.floorCells, p.balls, p.ballSize);
  if (!centers.length) return null;
  return ballColor(point, normalize(normal), normalize(incoming), 0, t, p, scene, centers, 0);
}

export function traceSample(u, v, W, H, t, params = {}) {
  const p = { ...SCENE.defaults, ...params };
  const view = camera(W, H, p.background);
  const scene = layout(p.background, W / H, p.floorCells, p.ballSize);
  const centers = ballCenters(t, p.background, W / H, p.floorCells, p.balls, p.ballSize);
  return traceRay(view.eye, view.ray(u, v), t, p, scene, centers).color;
}

export function renderReference(W, H, t, params = {}) {
  if (!Number.isInteger(W) || !Number.isInteger(H) || W < 1 || H < 1) throw new RangeError('render dimensions must be positive integers');
  const p = { ...SCENE.defaults, ...params };
  const view = camera(W, H, p.background);
  const scene = layout(p.background, W / H, p.floorCells, p.ballSize);
  const centers = ballCenters(t, p.background, W / H, p.floorCells, p.balls, p.ballSize);
  const offsets = p.aa === 1 ? SCENE.aaOffsets.slice(0, 1) : SCENE.aaOffsets.slice(1);
  const out = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const linear = [0, 0, 0];
      for (const [ox, oy] of offsets) {
        const sample = traceRay(view.eye, view.ray(x + 0.5 + ox, y + 0.5 + oy), t, p, scene, centers).color;
        for (let channel = 0; channel < 3; channel++) linear[channel] += sample[channel] / offsets.length;
      }
      const k = (y * W + x) * 3;
      out[k] = Math.round(linearToSrgb(linear[0]) * 255);
      out[k + 1] = Math.round(linearToSrgb(linear[1]) * 255);
      out[k + 2] = Math.round(linearToSrgb(linear[2]) * 255);
    }
  }
  return out;
}

export function hitAt(u, v, W, H, t, params = {}) {
  const p = { ...SCENE.defaults, ...params };
  const view = camera(W, H, p.background);
  const scene = layout(p.background, W / H, p.floorCells, p.ballSize);
  const centers = ballCenters(t, p.background, W / H, p.floorCells, p.balls, p.ballSize);
  return traceRay(view.eye, view.ray(u, v), t, p, scene, centers).kind;
}

export function cycleLook(current, constraints, step) {
  if (step !== 1 && step !== -1) throw new RangeError('step must be +1 or -1');
  const materials = constraints.material;
  const backgrounds = constraints.background;
  if (!materials?.length || !backgrounds?.length) throw new TypeError('material and background constraints are required');
  const mi = materials.indexOf(current.material);
  const bi = backgrounds.indexOf(current.background);
  if (mi < 0 || bi < 0) throw new RangeError('current look is outside the constraints');
  const total = materials.length * backgrounds.length;
  const index = (bi * materials.length + mi + step + total) % total;
  return { material: materials[index % materials.length], background: backgrounds[Math.floor(index / materials.length)] };
}
