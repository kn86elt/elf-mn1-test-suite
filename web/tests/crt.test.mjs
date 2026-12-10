import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CRT_DEFAULTS, createCrtSettingsStore, damperWireDepth, damperWireRows, dotPitchMm,
  formatColorBleed, formatMaskInfo, formatScanlineInfo, lineCount, maskLayout, normalizeCrtSettings,
  originalResolution, patternSize, scanlineLayout, sceneRowHeight,
} from '../src/demo/crt.js';

test('CRT settings normalize defaults, invalid enum values, ranges, and steps', () => {
  assert.deepEqual(normalizeCrtSettings(null), CRT_DEFAULTS);
  assert.deepEqual(normalizeCrtSettings({
    monitor: 'unknown', mask: 'invalid', damperWires: 'invalid', scanlineStrength: 3,
    beamWidth: 0.1, maskGroups: 5000, horizontalBleedWidth: 99, colorBleed: 0.26,
  }), {
    ...CRT_DEFAULTS,
    scanlineStrength: 1,
    beamWidth: 0.5,
    maskGroups: 1280,
    horizontalBleedWidth: 8,
    colorBleed: 0.25,
  });
  assert.equal(normalizeCrtSettings({ scanlineStrength: -1 }).scanlineStrength, 0);
  assert.equal(normalizeCrtSettings({ maskGroups: 165 }).maskGroups, 170);
  assert.equal(normalizeCrtSettings({ horizontalBleed: 0.77 }).horizontalBleed, 0.75);
});

test('CRT source resolution falls back to the selected scale without scanlines', () => {
  assert.deepEqual(originalResolution(3840, 2160, 'none', 0.5), { width: 1920, height: 1080 });
});

test('integer scanline spacing picks the nearest whole pixel for all 12 cases', () => {
  const cases = [
    [800, '31khz', 2, 400], [1080, '31khz', 2, 540], [1440, '31khz', 3, 480], [2160, '31khz', 4, 540],
    [800, '24khz', 2, 400], [1080, '24khz', 3, 360], [1440, '24khz', 4, 360], [2160, '24khz', 5, 432],
    [800, '15khz', 4, 200], [1080, '15khz', 5, 216], [1440, '15khz', 7, 206], [2160, '15khz', 11, 196],
  ];
  for (const [height, monitor, spacingPx, lineCount] of cases) {
    assert.deepEqual(scanlineLayout(height, monitor), { spacingPx, lineCount }, `${height}px ${monitor}`);
  }
  assert.deepEqual(scanlineLayout(300, '15khz'), { spacingPx: 2, lineCount: 150 });
  assert.deepEqual(scanlineLayout(1080, '24khz'), { spacingPx: 3, lineCount: 360 });
  assert.deepEqual(scanlineLayout(1440, '15khz'), { spacingPx: 7, lineCount: 206 });
  assert.deepEqual(scanlineLayout(1080, 'none'), { spacingPx: 0, lineCount: 0 });
});

test('CRT source row height and resolution match all §12 cases', () => {
  const cases = [
    {
      width: 1920, height: 1080, monitor: '24khz', spacingPx: 3,
      expected: [[1, 1, 1920, 1080], [0.5, 2, 960, 540], [0.25, 3, 640, 360]],
    },
    {
      width: 1920, height: 1080, monitor: '15khz', spacingPx: 5,
      expected: [[1, 1, 1920, 1080], [0.5, 2, 960, 540], [0.25, 4, 480, 270]],
    },
    {
      width: 3840, height: 2160, monitor: '24khz', spacingPx: 5,
      expected: [[1, 1, 3840, 2160], [0.5, 2, 1920, 1080], [0.25, 4, 960, 540]],
    },
    {
      width: 1280, height: 800, monitor: '24khz', spacingPx: 2,
      expected: [[1, 1, 1280, 800], [0.5, 2, 640, 400], [0.25, 2, 640, 400]],
    },
  ];
  let checked = 0;
  for (const { width, height, monitor, spacingPx, expected } of cases) {
    for (const [scale, expectedRowHeight, expectedWidth, expectedHeight] of expected) {
      assert.equal(
        sceneRowHeight(spacingPx, scale), expectedRowHeight,
        `${width}×${height} ${monitor} ×${scale} row height`,
      );
      assert.deepEqual(originalResolution(width, height, monitor, scale), {
        width: Math.max(1, Math.round(width / expectedRowHeight)),
        height: Math.max(1, Math.ceil(height / expectedRowHeight)),
      }, `${width}×${height} ${monitor} ×${scale}`);
      assert.deepEqual(originalResolution(width, height, monitor, scale), {
        width: expectedWidth, height: expectedHeight,
      }, `${width}×${height} ${monitor} ×${scale} expected output`);
      checked += 1;
    }
  }
  assert.equal(checked, 12);
});

test('CRT mask, line, dot pitch, and damper calculations match Appendix B', () => {
  assert.equal(lineCount('31khz'), 480);
  assert.equal(lineCount('24khz'), 400);
  assert.equal(lineCount('15khz'), 200);
  assert.equal(lineCount('none'), 0);
  assert.deepEqual(maskLayout(3840, 640), {
    requestedGroupCount: 640, actualGroupCount: 640, groupWidth: 6, detailed: true,
  });
  assert.equal(patternSize(maskLayout(3840, 640).groupWidth), 'large');
  assert.equal(maskLayout(1920, 640).actualGroupCount, 640);
  assert.equal(maskLayout(1920, 640).groupWidth, 3);
  assert.equal(patternSize(maskLayout(1920, 640).groupWidth), 'small');
  assert.equal(maskLayout(1200, 640).actualGroupCount, 400);
  assert.equal(dotPitchMm(640), 0.4375);
  assert.deepEqual(damperWireRows(2160, 'center'), [1080]);
  assert.deepEqual(damperWireRows(2160, 'two'), [720, 1440]);
  assert.equal(damperWireDepth(2160, 'aperture', 0.45), 0.225);
  assert.equal(damperWireDepth(2160, 'shadow', 0.45), 0);
});

test('CRT setting display strings show actual mask groups and color bleed percent', () => {
  assert.equal(formatMaskInfo(CRT_DEFAULTS, 3840), '640 組 ・ 0.44 mm ・ 大');
  assert.equal(formatColorBleed(0.25), '25%');
  assert.equal(formatMaskInfo({ ...CRT_DEFAULTS, mask: 'none' }, 3840), 'なし');
});

test('actual scanline display shows count and integer pixel spacing', () => {
  assert.equal(formatScanlineInfo(1080, '24khz'), '360 本 ・ 1本 3 画素');
  assert.equal(formatScanlineInfo(1440, '15khz'), '206 本 ・ 1本 7 画素');
  assert.equal(formatScanlineInfo(1080, 'none'), 'なし');
});

test('CRT UI uses revised labels and leaves resolution scale selectable', async () => {
  const app = await readFile(new URL('../src/ui/app.js', import.meta.url), 'utf8');
  const i18n = await readFile(new URL('../../shared/i18n/ja.json', import.meta.url), 'utf8');
  const scaleSelect = app.match(/const sel = h\('select', \{\s*id: `p-\$\{name\}`,([\s\S]*?)onchange:/);
  assert.ok(scaleSelect, 'demo parameter select is present');
  assert.doesNotMatch(scaleSelect[1], /disabled/);
  assert.match(app, /'CRT効果'/);
  assert.match(app, /'CRT効果の設定'/);
  assert.doesNotMatch(app, /画面効果/);
  assert.match(i18n, /ブラウン管風のCRT効果をかけたりできます/);
  assert.doesNotMatch(i18n, /画面効果/);
});

test('CRT settings persist and remain in memory when storage is unavailable', () => {
  const data = new Map();
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
  const first = createCrtSettingsStore(() => storage);
  const saved = first.save({ ...CRT_DEFAULTS, enabled: true, monitor: '31khz', colorBleed: 0.3 });
  assert.deepEqual(createCrtSettingsStore(() => storage).load(), saved);

  const blocked = createCrtSettingsStore(() => { throw new Error('storage blocked'); });
  const memoryValue = blocked.save({ ...CRT_DEFAULTS, enabled: true, horizontalBleed: 0.6 });
  assert.deepEqual(blocked.load(), memoryValue);
  assert.deepEqual(createCrtSettingsStore(() => ({ getItem: () => '{broken' })).load(), CRT_DEFAULTS);
});
