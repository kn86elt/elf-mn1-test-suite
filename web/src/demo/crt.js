const STORAGE_KEY = 'mn1ts.crt';

export const CRT_DEFAULTS = Object.freeze({
  enabled: false,
  monitor: '24khz',
  scanlineStrength: 0.55,
  beamWidth: 1,
  mask: 'shadow',
  maskStrength: 0.45,
  damperWires: 'center',
  maskGroups: 640,
  horizontalBleed: 0,
  horizontalBleedWidth: 2,
  colorBleed: 0,
});

export const CRT_MONITORS = Object.freeze([
  ['none', 'なし'],
  ['31khz', '31 kHz（480本）'],
  ['24khz', '24 kHz（400本）'],
  ['15khz', '15 kHz（200本）'],
]);

export const CRT_MASKS = Object.freeze([
  ['none', 'なし'],
  ['shadow', 'シャドウマスク'],
  ['aperture', 'アパーチャグリル'],
]);

export const CRT_DAMPER_WIRES = Object.freeze([
  ['none', 'なし'],
  ['center', '1本（中央）'],
  ['lower', '1本（下）'],
  ['two', '2本'],
]);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const enumValue = (value, allowed, fallback) => allowed.includes(value) ? value : fallback;

function steppedNumber(value, fallback, min, max, step) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const snapped = min + Math.round((number - min) / step) * step;
  return Number(clamp(snapped, min, max).toFixed(10));
}

function boundedNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? clamp(number, 0, 1) : fallback;
}

export function normalizeCrtSettings(value = {}) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : CRT_DEFAULTS.enabled,
    monitor: enumValue(source.monitor, CRT_MONITORS.map(([key]) => key), CRT_DEFAULTS.monitor),
    scanlineStrength: steppedNumber(source.scanlineStrength, CRT_DEFAULTS.scanlineStrength, 0, 1, 0.05),
    beamWidth: steppedNumber(source.beamWidth, CRT_DEFAULTS.beamWidth, 0.5, 2, 0.05),
    mask: enumValue(source.mask, CRT_MASKS.map(([key]) => key), CRT_DEFAULTS.mask),
    maskStrength: steppedNumber(source.maskStrength, CRT_DEFAULTS.maskStrength, 0, 1, 0.05),
    damperWires: enumValue(source.damperWires, CRT_DAMPER_WIRES.map(([key]) => key), CRT_DEFAULTS.damperWires),
    maskGroups: steppedNumber(source.maskGroups, CRT_DEFAULTS.maskGroups, 160, 1280, 10),
    horizontalBleed: steppedNumber(source.horizontalBleed, CRT_DEFAULTS.horizontalBleed, 0, 1, 0.05),
    horizontalBleedWidth: steppedNumber(source.horizontalBleedWidth, CRT_DEFAULTS.horizontalBleedWidth, 0.5, 8, 0.5),
    colorBleed: steppedNumber(source.colorBleed, CRT_DEFAULTS.colorBleed, 0, 1, 0.05),
  };
}

export function createCrtSettingsStore(getStorage = () => globalThis.localStorage) {
  let current = { ...CRT_DEFAULTS };
  let loaded = false;

  function load() {
    if (loaded) return { ...current };
    loaded = true;
    try {
      const raw = getStorage()?.getItem(STORAGE_KEY);
      if (raw !== null && raw !== undefined) current = normalizeCrtSettings(JSON.parse(raw));
    } catch {
      current = { ...CRT_DEFAULTS };
    }
    return { ...current };
  }

  function save(value) {
    current = normalizeCrtSettings(value);
    loaded = true;
    try {
      getStorage()?.setItem(STORAGE_KEY, JSON.stringify(current));
    } catch {
      // Keep current in memory for the lifetime of this page when storage is blocked.
    }
    return { ...current };
  }

  return Object.freeze({ load, save });
}

const defaultStore = createCrtSettingsStore();
export const loadCrtSettings = () => defaultStore.load();
export const saveCrtSettings = (value) => defaultStore.save(value);

export function lineCount(monitor) {
  if (monitor === '31khz') return 480;
  if (monitor === '24khz') return 400;
  if (monitor === '15khz') return 200;
  return 0;
}

export function scanlineLayout(outputHeight, monitor) {
  const height = Number(outputHeight);
  const requestedLineCount = lineCount(monitor);
  if (!Number.isFinite(height) || height <= 0 || requestedLineCount === 0) {
    return { spacingPx: 0, lineCount: 0 };
  }
  const spacingPx = Math.max(2, Math.ceil(height / requestedLineCount - 0.5));
  return { spacingPx, lineCount: Math.round(height / spacingPx) };
}

export function sceneRowHeight(spacingPx, resolutionScale) {
  const spacing = Number(spacingPx);
  const scale = Number(resolutionScale);
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return Number.isFinite(spacing) && spacing > 0 ? Math.min(spacing, 1 / safeScale) : 0;
}

export function crtEffectsEnabled(value = {}) {
  const settings = normalizeCrtSettings(value);
  return settings.enabled
    && (settings.monitor !== 'none' || settings.mask !== 'none' || settings.horizontalBleed > 0
      || settings.colorBleed > 0);
}

const OP_CRT_MASK_DETAIL_THRESHOLD = 6;
const OP_CRT_DAMPER_WIRE_POSITION_RATIOS = {
  center: [[1, 2]], lower: [[2, 3]], two: [[1, 3], [2, 3]],
};
const OP_CRT_DAMPER_WIRE_SHADOW_MM = 0.3;
const OP_CRT_DAMPER_WIRE_DEPTH_FACTOR = 0.5;

export function maskLayout(outputWidth, requestedGroupCount) {
  const width = Number(outputWidth);
  const requested = Number(requestedGroupCount);
  if (!Number.isFinite(width) || !Number.isFinite(requested) || !(width > 0) || !(requested > 0)) {
    return Object.freeze({ requestedGroupCount: 0, actualGroupCount: 0, groupWidth: 0, detailed: false });
  }
  const requestedGroupCountRounded = Math.max(1, Math.round(requested));
  const maximumGroupCount = Math.max(1, Math.floor(width / 3));
  const actualGroupCount = Math.min(requestedGroupCountRounded, maximumGroupCount);
  const groupWidth = width / actualGroupCount;
  return Object.freeze({
    requestedGroupCount: requestedGroupCountRounded,
    actualGroupCount,
    groupWidth,
    detailed: groupWidth >= OP_CRT_MASK_DETAIL_THRESHOLD,
  });
}

// A 15-inch 4:3 CRT shows about 13.8 inches diagonally, so its picture is about 280 mm wide.
// The dot pitch shown is that width divided by the RGB groups across it (the horizontal pitch).
export const REFERENCE_SCREEN_WIDTH_MM = 280;
export const REFERENCE_SCREEN_HEIGHT_MM = REFERENCE_SCREEN_WIDTH_MM * 3 / 4;

export function damperWireRows(height, mode) {
  const screenHeight = Number(height);
  const ratios = OP_CRT_DAMPER_WIRE_POSITION_RATIOS[mode];
  if (!Number.isFinite(screenHeight) || !(screenHeight > 0) || !ratios) return [];
  return ratios.map(([numerator, denominator]) => Math.floor(screenHeight * numerator / denominator));
}

export function damperWireDepth(height, mask, strength) {
  const screenHeight = Number(height);
  const amount = boundedNumber(strength, 0);
  if (mask !== 'aperture' || amount === 0 || !Number.isFinite(screenHeight) || !(screenHeight > 0)) return 0;
  const fullDepthHeight = REFERENCE_SCREEN_HEIGHT_MM / OP_CRT_DAMPER_WIRE_SHADOW_MM;
  return amount * OP_CRT_DAMPER_WIRE_DEPTH_FACTOR * Math.min(1, screenHeight / fullDepthHeight);
}

export function damperWireGain(y, height, mask, strength, mode = 'center') {
  const row = Number(y);
  if (!Number.isInteger(row)) return 1;
  const rows = damperWireRows(height, mode);
  const depth = damperWireDepth(height, mask, strength);
  return depth > 0 && rows.includes(row) ? 1 - depth : 1;
}

export function dotPitchMm(groupCount, screenWidthMm = REFERENCE_SCREEN_WIDTH_MM) {
  const count = Number(groupCount);
  return Number.isFinite(count) && count > 0 ? screenWidthMm / count : 0;
}

export function patternSize(groupWidth) {
  const width = Number(groupWidth);
  if (!Number.isFinite(width) || !(width > 0)) return 'none';
  if (width >= OP_CRT_MASK_DETAIL_THRESHOLD) return 'large';
  return width < 4.5 ? 'small' : 'medium';
}

export function originalResolution(outputWidth, outputHeight, monitor, resolutionScale) {
  const width = Number(outputWidth);
  const height = Number(outputHeight);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 1, height: 1 };
  }
  const scale = Number(resolutionScale);
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const { spacingPx } = scanlineLayout(height, monitor);
  const sourceRowHeight = sceneRowHeight(spacingPx, safeScale);
  if (sourceRowHeight > 0) {
    return {
      width: Math.max(1, Math.round(width / sourceRowHeight)),
      height: Math.max(1, Math.ceil(height / sourceRowHeight)),
    };
  }
  return {
    width: Math.max(1, Math.floor(width * safeScale)),
    height: Math.max(1, Math.floor(height * safeScale)),
  };
}

export function formatScanlineInfo(outputHeight, monitor) {
  const { spacingPx, lineCount: actualLineCount } = scanlineLayout(outputHeight, monitor);
  return spacingPx > 0 ? `${actualLineCount} 本 ・ 1本 ${spacingPx} 画素` : 'なし';
}

export function formatMaskInfo(settings, outputWidth) {
  const normalized = normalizeCrtSettings(settings);
  if (normalized.mask === 'none' || normalized.maskStrength === 0) return 'なし';
  const layout = maskLayout(outputWidth, normalized.maskGroups);
  const size = patternSize(layout.groupWidth);
  const labels = { small: '小', medium: '中', large: '大', none: 'なし' };
  return `${layout.actualGroupCount} 組 ・ ${dotPitchMm(layout.actualGroupCount).toFixed(2)} mm ・ ${labels[size]}`;
}

export function formatColorBleed(value) {
  return `${Math.round(normalizeCrtSettings({ colorBleed: value }).colorBleed * 100)}%`;
}
