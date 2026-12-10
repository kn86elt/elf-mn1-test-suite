import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPatterns, Unsupported } from '../src/display/patterns.js';
import { shared } from './helpers.mjs';

const P = createPatterns({ font: shared('specs/font5x7.json'), monoscope: shared('specs/monoscope.json') });
const fixtures = shared('fixtures/patterns.json');

test('every fixture case matches the Python reference bit-exactly', () => {
  const failures = [];
  for (const c of fixtures.cases) {
    let got;
    try {
      const img = P.render(c.renderer, c.params, c.width, c.height);
      got = { sha256: createHash('sha256').update(img.rgb()).digest('hex') };
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      got = { unsupported: true };
    }
    const exp = c.unsupported ? { unsupported: true } : { sha256: c.sha256 };
    if (JSON.stringify(got) !== JSON.stringify(exp)) failures.push(`${c.testId} ${c.renderer} ${c.width}x${c.height} ${JSON.stringify(c.params)}`);
  }
  assert.deepEqual(failures, [], `${failures.length}/${fixtures.cases.length} mismatches`);
  assert.ok(fixtures.cases.length > 100);
});

test('D01 and D08 match the SHA-256 reference tables', () => {
  const check = (renderer, params, dimensions, expected) => {
    for (const [width, height] of dimensions) {
      const got = createHash('sha256').update(P.render(renderer, params, width, height).rgb()).digest('hex');
      assert.equal(got, expected[`${width}x${height}`], `${renderer} ${JSON.stringify(params)} ${width}x${height}`);
    }
  };
  check('monoscope', { id: 'D01' }, [
    [64, 36], [65, 37], [36, 64], [320, 180], [180, 320], [257, 20], [240, 180], [420, 180], [181, 323],
    [1280, 720], [1920, 1080], [1080, 1920],
  ], {
    '64x36': 'ff6ade1f4c257b3c928549e331fa270d86456ab00b27d143cb5236c7496d1f51',
    '65x37': '322ebb4f69d464c5bdb87d74465d99453632a415d68e836dc08a6842038ffb54',
    '36x64': '4880794f69f5b26c05a1e19eb5664518ef521780fa4851b6c09068d43cf89ed9',
    '320x180': '2efe708a80c04f2e85fa4feb6fe58407c199703d587984f0ccbc92c659e2a5dc',
    '180x320': '6c7d21fbdca9109e9077fe43fa7b91647c6bf7b9ece6c5e1e9f245f53b1f3ecd',
    '257x20': '56aa8bc9324b484abf8f93f60d20aabc87bbae7fd1cc7cee2c9a24dc268a7267',
    '240x180': '3e7a1a4378b7706f427d04d58b147efe9d7c595b202556be63d6241b270d5ad7',
    '420x180': '7a6ec37450f8ddc5911a6f7c0dbea4181ad67a10807e4dc76af7bd7bc54f4782',
    '181x323': '3d37817c6b385b6b9a19c80debd7f0d86a86b3ca0062be32a54984caaf3ac2de',
    '1280x720': '96969ccc8056945d71911d773a34823003ebb232c50f6cac77ce397fa6b6bfd8',
    '1920x1080': '0f3b446486edfe503e5ab60dedf7333b96ba7c1be37ee7107799245480dc6bcc',
    '1080x1920': '30b1f6a22599f0149992cbe33f03957b31d38e5b7dabeed042bad069f9379932',
  });
  const table = {
    whiteOnBlack: ['9aab3f90694c1837d14a194c8ad05f63677846c3a7b94475327791faa8aa2e25', '8550d7183640fba2b17846ce82fcf0d14fc34f3f55f3ad8a7e90f2003e5ed974', '3c751552dbfd56b9ba6cdfd2ab4f6acd6022cb980883c4853623708cfdbbb38b'],
    blackOnWhite: ['465509f5e3bbd54e6b4f2729c13b359801dabda29612ce0b2752c63cf5f67588', 'd86145fd865ab8a94aa570a6298239e03abf330821ea5c2b1f4d78afbcc9214c', '5b7237f5cea319e4cda8e9da0314e5c7884f6f4f99b0fbaf1046813659b49775'],
    color: ['73f225364e47970279a5bc89b78c8fd268a0136aff821908f9cb3123eb0e33bb', '68e14611696a8e90d5b89cbce11fabf47d04ad211cddbec03e3420339a1dd2f2', 'a52e70c295e08736e1a352256c0d12af74f24496b9bbf03793b89dda9767bb68'],
  };
  for (const [mode, hashes] of Object.entries(table)) {
    check('text', { mode }, [[64, 36], [1920, 1080], [1080, 1920]], {
      '64x36': hashes[0], '1920x1080': hashes[1], '1080x1920': hashes[2],
    });
  }
});

test('every catalog display renderer except motion has a JS implementation', () => {
  const cat = shared('tests/catalog.json');
  for (const t of cat.tests.filter((t) => t.category === 'display' && t.renderer !== 'motion')) {
    assert.ok(P.renderers.includes(t.renderer), t.renderer);
  }
});

test('1px stripes start with colors[0] at the origin', () => {
  const img = P.render('pixelPattern', { periodPx: 2, orientation: 'vertical' }, 5, 1);
  assert.deepEqual([...img.rgb()], [0, 0, 0, 255, 255, 255, 0, 0, 0, 255, 255, 255, 0, 0, 0]);
});

test('unknown renderer is an error, too-narrow gradient is Unsupported', () => {
  assert.throws(() => P.render('nope', {}, 4, 4), /unknown renderer/);
  assert.throws(() => P.render('gradient', { steps: 256 }, 255, 4), Unsupported);
  assert.throws(() => P.render('monoscope', {}, 13, 20), Unsupported);
  const oldSpec = createPatterns({ font: shared('specs/font5x7.json'), monoscope: { schemaVersion: 1 } });
  assert.throws(() => oldSpec.render('monoscope', {}, 64, 36), /schemaVersion must be 2/);
});
