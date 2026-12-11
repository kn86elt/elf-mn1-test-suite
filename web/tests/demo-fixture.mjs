import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { camera, ballCenters, cycleLook, layout, renderReference, resizeBall, SCENE } from '../src/demo/scene.js';

const aspects = [16 / 9, 0.5];
const floorCells = [8, 10, 12];
const times = {
  room: [0, 0.35, 1, 5, 12.3, 30, 60],
  wall4: [0, 1, 5, 10, 20, 30],
  wall32: [0, 1, 5, 10],
};

export function buildDemoFixture() {
  const layouts = [];
  const cameras = [];
  for (const background of SCENE.backgroundOrder) {
    for (const aspect of aspects) {
      const view = camera(aspect, 1, background);
      cameras.push({ background, aspect, eye: view.eye, fwd: view.fwd, up: view.up, halfHeight: view.halfHeight });
      for (const cells of floorCells) layouts.push({ background, aspect, floorCells: cells, ballSize: 1, ...layout(background, aspect, cells) });
      if (background === 'wall') continue;
      for (const ballSize of [0.5, 2]) layouts.push({ background, aspect, floorCells: 10, ballSize, ...layout(background, aspect, 10, ballSize) });
    }
  }

  const centers = [];
  const cases = [
    { background: 'shallow', aspect: 16 / 9, floorCells: 10, balls: 4, times: times.room },
    { background: 'room', aspect: 16 / 9, floorCells: 10, balls: 4, times: times.room },
    { background: 'wall', aspect: 16 / 9, floorCells: 10, balls: 4, times: times.wall4 },
    { background: 'wall', aspect: 16 / 9, floorCells: 10, balls: 32, times: times.wall32 },
  ];
  for (const background of ['shallow', 'room']) for (const ballSize of [0.5, 2]) {
    cases.push({ background, aspect: 16 / 9, floorCells: 10, balls: 4, ballSize, times: [1, 12.3, 60] });
  }
  for (const { ballSize = 1, ...item } of cases) for (const t of item.times) {
    centers.push({ background: item.background, aspect: item.aspect, floorCells: item.floorCells, balls: item.balls, ballSize, t,
      centers: ballCenters(t, item.background, item.aspect, item.floorCells, item.balls, ballSize) });
  }

  // The size changes on the way, and the ball goes on from where it is.
  const resized = [];
  for (const background of ['shallow', 'room']) for (const aspect of aspects) {
    const steps = [];
    let start = null, size = 1;
    for (const [t, ballSize] of [[3.1, 1.8], [7.7, 2], [7.9, 0.5], [20, 1.35]]) {
      start = resizeBall(t, background, aspect, 10, size, ballSize, start);
      size = ballSize;
      steps.push({ t, ballSize, samples: [0, 0.05, 1.7, 9].map((after) => ({
        t: t + after, center: ballCenters(t + after, background, aspect, 10, 4, size, start)[0] })) });
    }
    resized.push({ background, aspect, floorCells: 10, steps });
  }

  const images = [];
  for (const background of SCENE.backgroundOrder) {
    const t = background === 'wall' ? 9.3 : 2.35;
    for (const material of SCENE.materialOrder) {
      const params = { background, material, floorCells: 10, balls: 4, ballSize: 1, aa: 4, shadows: true };
      images.push({ background, material, aspect: 16 / 9, width: 48, height: 27, t, ...params, rgb: Buffer.from(renderReference(48, 27, t, params)).toString('base64') });
    }
  }
  for (const background of SCENE.backgroundOrder) {
    const t = background === 'wall' ? 9.3 : 2.35;
    const params = { background, material: 'mirror', floorCells: 10, balls: 4, ballSize: 1, aa: 4, shadows: true };
    images.push({ background, material: 'mirror', aspect: 0.5, width: 27, height: 54, t, ...params,
      rgb: Buffer.from(renderReference(27, 54, t, params)).toString('base64') });
  }

  for (const [background, material, ballSize] of [['shallow', 'checker', 2], ['room', 'glass', 0.5], ['room', 'mirror', 2]]) {
    const params = { background, material, floorCells: 10, balls: 4, ballSize, aa: 4, shadows: true };
    images.push({ background, material, aspect: 16 / 9, width: 48, height: 27, t: 2.35, ...params,
      rgb: Buffer.from(renderReference(48, 27, 2.35, params)).toString('base64') });
  }

  const looks = [];
  let current = { ...SCENE.defaults };
  for (let i = 0; i < 18; i++) {
    current = cycleLook(current, { material: SCENE.materialOrder, background: SCENE.backgroundOrder }, 1);
    looks.push({ material: current.material, background: current.background });
  }
  return { layouts, cameras, centers, resized, images, looks };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const output = fileURLToPath(new URL('../../shared/fixtures/demo.json', import.meta.url));
  writeFileSync(output, `${JSON.stringify(buildDemoFixture(), null, 2)}\n`);
}
