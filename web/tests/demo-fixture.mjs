import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { camera, ballCenters, cycleLook, layout, renderReference, SCENE } from '../src/demo/scene.js';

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
      for (const cells of floorCells) layouts.push({ background, aspect, floorCells: cells, ...layout(background, aspect, cells) });
    }
  }

  const centers = [];
  const cases = [
    { background: 'shallow', aspect: 16 / 9, floorCells: 10, balls: 4, times: times.room },
    { background: 'room', aspect: 16 / 9, floorCells: 10, balls: 4, times: times.room },
    { background: 'wall', aspect: 16 / 9, floorCells: 10, balls: 4, times: times.wall4 },
    { background: 'wall', aspect: 16 / 9, floorCells: 10, balls: 32, times: times.wall32 },
  ];
  for (const item of cases) for (const t of item.times) {
    centers.push({ background: item.background, aspect: item.aspect, floorCells: item.floorCells, balls: item.balls, t,
      centers: ballCenters(t, item.background, item.aspect, item.floorCells, item.balls) });
  }

  const images = [];
  for (const background of SCENE.backgroundOrder) {
    const t = background === 'wall' ? 9.3 : 2.35;
    for (const material of SCENE.materialOrder) {
      const params = { background, material, floorCells: 10, balls: 4, aa: 4, shadows: true };
      images.push({ background, material, aspect: 16 / 9, width: 48, height: 27, t, ...params, rgb: Buffer.from(renderReference(48, 27, t, params)).toString('base64') });
    }
  }
  for (const background of SCENE.backgroundOrder) {
    const t = background === 'wall' ? 9.3 : 2.35;
    const params = { background, material: 'mirror', floorCells: 10, balls: 4, aa: 4, shadows: true };
    images.push({ background, material: 'mirror', aspect: 0.5, width: 27, height: 54, t, ...params,
      rgb: Buffer.from(renderReference(27, 54, t, params)).toString('base64') });
  }

  const looks = [];
  let current = { ...SCENE.defaults };
  for (let i = 0; i < 18; i++) {
    current = cycleLook(current, { material: SCENE.materialOrder, background: SCENE.backgroundOrder }, 1);
    looks.push({ material: current.material, background: current.background });
  }
  return { layouts, cameras, centers, images, looks };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const output = fileURLToPath(new URL('../../shared/fixtures/demo.json', import.meta.url));
  writeFileSync(output, `${JSON.stringify(buildDemoFixture(), null, 2)}\n`);
}
