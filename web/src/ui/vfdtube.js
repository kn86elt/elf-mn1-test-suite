// The tube of the level meters and spectra, and the front panel over the whole display area.
// No ctx.filter and no roundRect: Safari 14 has neither.

import { FRONT_PANEL_COLOR, TUBE_RECTS, VFD_PALETTE, VFD_RED, VFD_TUBE, VFD_TUBE_RED, tubeSegments, tubeTexts } from './vfd.js';

export const GLOW_MARGIN = 16; // rack units around the tube, so that the glow spills over its edge
const GLOW_STEPS = [2, 4, 8, 16];
const FILAMENTS = [25.5, 56.5, 93.25, 123.75, 154.25, 184.75, 223, 257, 291, 325];

const css = (color, alpha = 1) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/** Frees the pixels now; Safari keeps them until a later garbage collection otherwise. */
function freeCanvas(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

export function roundedPath(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

/** What lies in front of the light: mesh, filaments and the reflection of the glass. It never changes. */
export function drawTubeFront(ctx, orientation, scale, decoration = true) {
  const { width, height } = TUBE_RECTS[orientation];
  if (decoration) {
    const pixel = 1 / scale;
    const step = Math.max(1.5, 3 * pixel);
    ctx.strokeStyle = 'rgba(0,0,0,.30)';
    ctx.lineWidth = Math.max(pixel * 0.8, 0.35);
    ctx.beginPath();
    for (let x = -height; x < width; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + height * 0.577, height);
      ctx.moveTo(x + height * 0.577, 0);
      ctx.lineTo(x, height);
    }
    ctx.stroke();
    for (const y of FILAMENTS) {
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(0, y - 0.35, width, 0.9);
      ctx.fillStyle = 'rgba(255,118,60,.20)';
      ctx.fillRect(0, y - 0.2, width, 0.45);
    }
  }
  const shine = ctx.createLinearGradient(0, 0, height * 0.9, height);
  shine.addColorStop(0, 'rgba(255,255,255,.075)');
  shine.addColorStop(0.45, 'rgba(255,255,255,.02)');
  shine.addColorStop(0.46, 'rgba(255,255,255,0)');
  ctx.fillStyle = shine;
  ctx.fillRect(0, 0, width, height);
}

function drawTexts(ctx, orientation, color) {
  ctx.font = '10px ui-monospace, Consolas, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  for (const { text, x, y, align } of tubeTexts(orientation)) {
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
  }
}

/**
 * Whether a segment shines. levels: { meter: [left, right], bands: [left, right] }, where a meter is
 * { lit, peak } and the bands are { lit: [], peak: [] }; lit counts segments, peak is an index or null.
 */
function isLit(segment, levels) {
  if (segment.part === 'meter') {
    const { lit, peak } = levels.meter[segment.channel];
    return segment.index < lit || segment.index === peak;
  }
  const { lit, peak } = levels.bands[segment.channel];
  return segment.row < lit[segment.index] || segment.row === peak[segment.index];
}

export class VfdTube {
  constructor() {
    this.key = null;
    this.layers = null;
    this.orientation = null;
    this.segments = [];
  }

  release() {
    if (this.layers) {
      const { back, front, core, textLit, textGlow, glow, down, up } = this.layers;
      for (const canvas of [back, front, core, textLit, textGlow, glow, ...down, ...up]) if (canvas) freeCanvas(canvas);
    }
    this.layers = null;
    this.key = null;
  }

  segmentsOf(orientation) {
    if (orientation !== this.orientation) {
      this.orientation = orientation;
      this.segments = tubeSegments(orientation);
    }
    return this.segments;
  }

  /** The current flat look: no glow, no mesh, no reflection. */
  drawFlat(ctx, orientation, scale, color, levels) {
    this.release();
    const { width, height } = TUBE_RECTS[orientation];
    const palette = VFD_PALETTE[color];
    ctx.save();
    ctx.scale(scale, scale);
    ctx.fillStyle = '#050607';
    ctx.fillRect(0, 0, width, height);
    for (const segment of this.segmentsOf(orientation)) {
      const colors = segment.red ? VFD_RED : palette;
      ctx.fillStyle = isLit(segment, levels) ? colors.lit : colors.ghost;
      ctx.fillRect(segment.x, segment.y, segment.width, segment.height);
    }
    drawTexts(ctx, orientation, palette.legend);
    ctx.restore();
  }

  /** Everything that changes only with the size or the colour. */
  build(orientation, scale, color, decoration, withFront) {
    const key = [orientation, scale, color, decoration, withFront].join();
    if (key === this.key) return this.layers;
    this.release();
    this.key = key;
    const { width, height } = TUBE_RECTS[orientation];
    const colors = VFD_TUBE[color];
    const layer = () => {
      const canvas = makeCanvas(width * scale, height * scale);
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      return { canvas, ctx };
    };

    const back = layer();
    const depth = back.ctx.createLinearGradient(0, 0, 0, height);
    depth.addColorStop(0, '#0b0e0f');
    depth.addColorStop(1, '#050607');
    back.ctx.fillStyle = depth;
    back.ctx.fillRect(0, 0, width, height);
    for (const segment of this.segmentsOf(orientation)) {
      back.ctx.fillStyle = css(segment.red ? VFD_TUBE_RED.off : colors.off);
      back.ctx.fillRect(segment.x, segment.y, segment.width, segment.height);
    }

    const front = withFront ? layer() : null;
    if (front) drawTubeFront(front.ctx, orientation, scale, decoration);

    const textLit = layer();
    drawTexts(textLit.ctx, orientation, css(colors.lit, 0.9));
    const textGlow = makeCanvas(width, height);
    drawTexts(textGlow.getContext('2d'), orientation, css(colors.glow, 0.6));

    // The glow starts from one pixel per rack unit, so that its width does not depend on the screen size.
    const glowWidth = width + 2 * GLOW_MARGIN;
    const glowHeight = height + 2 * GLOW_MARGIN;
    this.layers = {
      width, height, back: back.canvas, front: front?.canvas, core: layer().canvas, textLit: textLit.canvas, textGlow,
      glow: makeCanvas(glowWidth, glowHeight),
      down: GLOW_STEPS.map((k) => makeCanvas(glowWidth / k, glowHeight / k)),
      up: GLOW_STEPS.slice(0, -1).map((k) => makeCanvas(glowWidth / k, glowHeight / k)),
    };
    return this.layers;
  }

  /**
   * The glowing look. decoration false leaves out the mesh and the filaments (only for checks);
   * front false leaves out everything of drawTubeFront, which the light drawing has on its own layer.
   */
  draw(ctx, orientation, scale, color, levels, { decoration = true, front = true } = {}) {
    const layers = this.build(orientation, scale, color, decoration, front);
    const colors = VFD_TUBE[color];
    const core = layers.core.getContext('2d');
    core.setTransform(1, 0, 0, 1, 0, 0);
    core.clearRect(0, 0, layers.core.width, layers.core.height);
    core.scale(scale, scale);
    const glow = layers.glow.getContext('2d');
    glow.setTransform(1, 0, 0, 1, 0, 0);
    glow.fillStyle = '#000';
    glow.fillRect(0, 0, layers.glow.width, layers.glow.height);
    glow.translate(GLOW_MARGIN, GLOW_MARGIN);

    const lit = this.segmentsOf(orientation).filter((segment) => isLit(segment, levels));
    for (const red of [false, true]) {
      const { lit: litColor, core: coreColor, glow: glowColor } = red ? VFD_TUBE_RED : colors;
      const group = lit.filter((segment) => segment.red === red);
      core.fillStyle = css(litColor);
      for (const s of group) core.fillRect(s.x, s.y, s.width, s.height);
      core.fillStyle = css(coreColor);
      for (const s of group) {
        const insetX = Math.min(0.7, s.width * 0.22);
        const insetY = Math.min(0.7, s.height * 0.22);
        core.fillRect(s.x + insetX, s.y + insetY, s.width - 2 * insetX, s.height - 2 * insetY);
      }
      glow.fillStyle = css(glowColor);
      for (const s of group) glow.fillRect(s.x, s.y, s.width, s.height);
    }
    core.setTransform(1, 0, 0, 1, 0, 0);
    core.drawImage(layers.textLit, 0, 0);
    glow.drawImage(layers.textGlow, 0, 0);
    this.spreadGlow();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, layers.width * scale, layers.height * scale);
    ctx.clip();
    ctx.drawImage(layers.back, 0, 0);
    this.addGlow(ctx, scale, 0.72);
    ctx.drawImage(layers.core, 0, 0);
    this.addGlow(ctx, scale, 0.28);
    if (front) ctx.drawImage(layers.front, 0, 0);
    ctx.restore();
  }

  /** Shrinks the source step by step, then adds the small pictures back up to half size. */
  spreadGlow() {
    const { glow, down, up } = this.layers;
    let source = glow;
    for (const target of down) {
      const ctx = target.getContext('2d');
      ctx.globalCompositeOperation = 'copy';
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, target.width, target.height);
      source = target;
    }
    for (let i = up.length - 1; i >= 0; i--) {
      const target = up[i];
      const ctx = target.getContext('2d');
      ctx.globalCompositeOperation = 'copy';
      ctx.globalAlpha = 1;
      ctx.drawImage(down[i], 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.75;
      ctx.drawImage(source, 0, 0, target.width, target.height);
      source = target;
    }
  }

  /** Adds the glow of the last draw(); the origin is the top left corner of the tube. */
  addGlow(ctx, scale, alpha) {
    const { width, height, up } = this.layers;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.drawImage(up[0], -GLOW_MARGIN * scale, -GLOW_MARGIN * scale,
      (width + 2 * GLOW_MARGIN) * scale, (height + 2 * GLOW_MARGIN) * scale);
    ctx.restore();
  }
}

/** Brushed metal: each row walks at random; the mirrored half makes the pattern repeat without a seam. */
function makeBrush() {
  const canvas = makeCanvas(1024, 256);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width, canvas.height);
  let seed = 12345;
  const random = () => {
    seed = (Math.imul(seed ^ seed >>> 15, 2246822519) ^ Math.imul(seed ^ seed >>> 13, 3266489917)) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < canvas.height; y++) {
    let value = random() * 255;
    for (let x = 0; x < canvas.width / 2; x++) {
      value = Math.max(0, Math.min(255, value + (random() - 0.5) * 26));
      for (const column of [x, canvas.width - 1 - x]) {
        const i = (y * canvas.width + column) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
        image.data[i + 3] = 255;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** One plate over the whole display area; its windows are fully transparent. */
export class FrontPanel {
  constructor() {
    this.key = null;
    this.canvas = null;
  }

  release() {
    if (this.canvas) freeCanvas(this.canvas);
    this.canvas = null;
    this.key = null;
  }

  /** windows: { x, y, width, height, radius } in device pixels; lip is the width of their shaded edge. */
  picture(width, height, dpr, windows, lip) {
    const key = [width, height, dpr, lip, ...windows.map((w) => [w.x, w.y, w.width, w.height, w.radius].map((v) => Math.round(v * 4)))].join();
    if (key === this.key) return this.canvas;
    this.release();
    this.key = key;
    this.canvas = makeCanvas(width, height);
    const ctx = this.canvas.getContext('2d');
    const shade = (factor) => css(FRONT_PANEL_COLOR.map((value) => Math.max(0, Math.min(255, Math.round(value * factor)))));
    const light = ctx.createLinearGradient(0, 0, 0, height);
    light.addColorStop(0, shade(1.12));
    light.addColorStop(0.5, shade(1));
    light.addColorStop(1, shade(0.84));
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
    const brush = makeBrush();
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = ctx.createPattern(brush, 'repeat');
    ctx.fillRect(0, 0, width / dpr, height / dpr);
    ctx.restore();
    freeCanvas(brush);
    ctx.fillStyle = 'rgba(255,255,255,.10)';
    ctx.fillRect(0, 0, width, Math.max(1, dpr));
    for (const w of windows) {
      roundedPath(ctx, w.x - lip, w.y - lip, w.width + 2 * lip, w.height + 2 * lip, w.radius + lip);
      const edge = ctx.createLinearGradient(0, w.y - lip, 0, w.y + w.height + lip);
      edge.addColorStop(0, 'rgba(0,0,0,.85)');
      edge.addColorStop(1, 'rgba(255,255,255,.22)');
      ctx.fillStyle = edge;
      ctx.fill();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      roundedPath(ctx, w.x, w.y, w.width, w.height, w.radius);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    return this.canvas;
  }
}
