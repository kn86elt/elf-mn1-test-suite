// 2D test pattern renderers (Web implementation).
//
// Bit-exact port of tools/tsassets/patterns.py: same integer arithmetic, same
// draw order. shared/fixtures/patterns.json holds pixel hashes both must match
// (web/tests/patterns.test.mjs). Algorithms: docs/wiki/10-Pattern-Algorithms.md.

export class Unsupported extends Error {}

const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const fdiv = (a, b) => Math.floor(a / b);

// ---------------------------------------------------------------- image

/** RGBA8 image, alpha always 255 (directly usable as ImageData). */
export class Img {
  constructor(w, h, color = BLACK) {
    if (!(w > 0 && h > 0)) throw new Unsupported(`empty target ${w}x${h}`);
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
    this.fill(color);
  }

  fill(c) {
    const d = this.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
    }
  }

  put(x, y, c) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.data[i] = c[0]; this.data[i + 1] = c[1]; this.data[i + 2] = c[2];
  }

  /** Fill [x0,x1) x [y0,y1), clipped to the image. */
  rect(x0, y0, x1, y1, c) {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0);
    x1 = Math.min(this.w, x1); y1 = Math.min(this.h, y1);
    for (let y = y0; y < y1; y++) {
      let i = (y * this.w + x0) * 4;
      for (let x = x0; x < x1; x++, i += 4) {
        this.data[i] = c[0]; this.data[i + 1] = c[1]; this.data[i + 2] = c[2];
      }
    }
  }

  blit(src, ox, oy) {
    for (let y = 0; y < src.h; y++) {
      const ty = oy + y;
      if (ty < 0 || ty >= this.h) continue;
      for (let x = 0; x < src.w; x++) {
        const tx = ox + x;
        if (tx < 0 || tx >= this.w) continue;
        const s = (y * src.w + x) * 4, t = (ty * this.w + tx) * 4;
        this.data[t] = src.data[s]; this.data[t + 1] = src.data[s + 1]; this.data[t + 2] = src.data[s + 2];
      }
    }
  }

  /** Row-major RGB bytes (the fixture hashing format). */
  rgb() {
    const out = new Uint8Array(this.w * this.h * 3);
    for (let i = 0, j = 0; i < this.data.length; i += 4, j += 3) {
      out[j] = this.data[i]; out[j + 1] = this.data[i + 1]; out[j + 2] = this.data[i + 2];
    }
    return out;
  }
}

function rgbColor(c) {
  if (!Array.isArray(c) || c.length !== 3 || c.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) {
    throw new Error(`invalid color ${JSON.stringify(c)}`);
  }
  return c;
}

function grid(img, spacing, c) {
  const { w, h } = img;
  const cx = fdiv(w, 2), cy = fdiv(h, 2);
  const mod = (a, n) => ((a % n) + n) % n;
  for (let x = 0; x < w; x++) if (mod(x - cx, spacing) === 0) img.rect(x, 0, x + 1, h, c);
  for (let y = 0; y < h; y++) if (mod(y - cy, spacing) === 0) img.rect(0, y, w, y + 1, c);
}

// ---------------------------------------------------------------- renderer factory

const COLOR_BAR_ORDER = [[1, 1, 1], [1, 1, 0], [0, 1, 1], [0, 1, 0], [1, 0, 1], [1, 0, 0], [0, 0, 1], [0, 0, 0]];
const CHANNEL_MASK = { gray: [1, 1, 1], red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1] };
const NEAR_START = { black: 0, white: 223 };
const NEAR_COUNT = 33;
const R = [255, 0, 0], G = [0, 255, 0], B = [0, 0, 255], C = [0, 255, 255], M = [255, 0, 255], Y = [255, 255, 0];
const TEXT_SAMPLE = 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789';
const TEXT_MARGIN = 4;
const TEXT_LINES = {
  whiteOnBlack: [BLACK, [1, 1, 2, 3, 4, 6, 8], [WHITE]],
  blackOnWhite: [WHITE, [1, 1, 2, 3, 4, 6, 8], [BLACK]],
  color: [BLACK, [1, 1, 2, 3], [R, G, B, C, M, Y]],
};

/**
 * @param {{font: object, monoscope: object}} specs  shared/specs/font5x7.json and monoscope.json
 */
export function createPatterns(specs) {
  const font = specs.font;

  function textWidth(text, scale) {
    const n = [...text].length;
    return n === 0 ? 0 : (n * font.advance - (font.advance - font.glyphWidth)) * scale;
  }

  function drawText(img, x, y, text, scale, c) {
    [...text].forEach((ch0, i) => {
      const ch = font.lowercase === 'toUpper' ? ch0.toUpperCase() : ch0;
      const rows = font.glyphs[ch] || font.glyphs[font.fallback];
      const gx = x + i * font.advance * scale;
      rows.forEach((row, ry) => {
        for (let rx = 0; rx < row.length; rx++) {
          if (row[rx] !== '#') continue;
          const px = gx + rx * scale, py = y + ry * scale;
          img.rect(px, py, px + scale, py + scale, c);
        }
      });
    });
  }

  const solid = (p, w, h) => new Img(w, h, rgbColor(p.color));

  function colorBars(p, w, h) {
    const level = p.level ?? 255;
    const img = new Img(w, h);
    for (let x = 0; x < w; x++) {
      const m = COLOR_BAR_ORDER[fdiv(x * 8, w)];
      img.rect(x, 0, x + 1, h, m.map((v) => v * level));
    }
    return img;
  }

  function rampValues(n, steps) {
    const v = new Array(n);
    if (steps === 0) {
      if (n < 2) throw new Unsupported('continuous ramp needs at least 2 columns');
      for (let x = 0; x < n; x++) v[x] = fdiv(2 * x * 255 + (n - 1), 2 * (n - 1));
      return v;
    }
    if (steps < 2 || steps > 256) throw new Error('steps must be 0 or 2..256');
    if (n < steps) throw new Unsupported(`${steps} steps need at least ${steps} columns, have ${n}`);
    for (let x = 0; x < n; x++) {
      const k = fdiv(x * steps, n);
      v[x] = fdiv(2 * k * 255 + (steps - 1), 2 * (steps - 1));
    }
    return v;
  }

  function gradient(p, w, h) {
    const steps = p.steps ?? 0;
    const channel = p.channel ?? 'gray';
    const v = rampValues(w, steps);
    const img = new Img(w, h);
    const rowMask = channel === 'all'
      ? (y) => CHANNEL_MASK[['gray', 'red', 'green', 'blue'][fdiv(y * 4, h)]]
      : () => CHANNEL_MASK[channel];
    for (let y = 0; y < h; y++) {
      const m = rowMask(y);
      for (let x = 0; x < w; x++) img.put(x, y, [v[x] * m[0], v[x] * m[1], v[x] * m[2]]);
    }
    return img;
  }

  function nearBand(img, y0, y1, start) {
    for (let x = 0; x < img.w; x++) {
      const v = start + fdiv(x * NEAR_COUNT, img.w);
      img.rect(x, y0, x + 1, y1, [v, v, v]);
    }
  }

  function nearLevels(p, w, h) {
    const range = p.range ?? 'both';
    if (w < NEAR_COUNT) throw new Unsupported(`near levels need at least ${NEAR_COUNT} columns`);
    const img = new Img(w, h);
    if (range === 'both') {
      const mid = fdiv(h, 2);
      nearBand(img, 0, mid, NEAR_START.black);
      nearBand(img, mid, h, NEAR_START.white);
    } else {
      if (!(range in NEAR_START)) throw new Error(`unknown range ${range}`);
      nearBand(img, 0, h, NEAR_START[range]);
    }
    return img;
  }

  function pixelPattern(p, w, h) {
    const period = p.periodPx ?? 2;
    if (!Number.isInteger(period) || period < 2 || period % 2) throw new Error('periodPx must be an even number >= 2');
    const n = period / 2;
    const [c0, c1] = (p.colors ?? [BLACK, WHITE]).map(rgbColor);
    const o = p.orientation ?? 'vertical';
    const f = {
      vertical: (x) => fdiv(x, n) % 2,
      horizontal: (x, y) => fdiv(y, n) % 2,
      checker: (x, y) => (fdiv(x, n) + fdiv(y, n)) % 2,
      diagonal: (x, y) => fdiv(x + y, n) % 2,
    }[o];
    if (!f) throw new Error(`unknown orientation ${o}`);
    const img = new Img(w, h, c0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (f(x, y) === 1) img.put(x, y, c1);
    return img;
  }

  function text(p, w, h) {
    const mode = p.mode ?? 'whiteOnBlack';
    if (!TEXT_LINES[mode]) throw new Error(`unknown mode ${mode}`);
    const [bg, scales, colors] = TEXT_LINES[mode];
    const unit = (p.text ?? TEXT_SAMPLE) + '  ';
    const img = new Img(w, h, bg);
    let y = TEXT_MARGIN;
    let i = 0;
    for (;;) {
      const scale = scales[i % scales.length], c = colors[i % colors.length];
      if (y + 7 * scale > h - TEXT_MARGIN) break;
      const n = fdiv(w - 2 * TEXT_MARGIN + scale, 6 * scale);
      if (n > 0) {
        const chars = [...unit];
        let line = '';
        for (let j = 0; j < n; j++) line += chars[j % chars.length];
        drawText(img, TEXT_MARGIN, y, line, scale, c);
      }
      y += 8 * scale + TEXT_MARGIN;
      i++;
      if (i % scales.length === 0) {
        const divider = mode === 'color' ? WHITE : colors[0];
        if (w - TEXT_MARGIN > TEXT_MARGIN) {
          for (const row of [y, y + 2, y + 4]) if (row < h - TEXT_MARGIN) img.rect(TEXT_MARGIN, row, w - TEXT_MARGIN, row + 1, divider);
        }
        y += 8;
      }
    }
    return img;
  }

  function labelledPatches(img, items, y0, y1, labelColor, clearLabel) {
    const n = items.length;
    const w = img.w;
    items.forEach(([label, color], k) => {
      const xa = fdiv((2 * k + 1) * w, 2 * n + 1);
      const xb = fdiv((2 * k + 2) * w, 2 * n + 1);
      img.rect(xa, y0, xb, y1, color);
      const tw = textWidth(label, 1);
      const tx = xa + fdiv(xb - xa - tw, 2);
      if (clearLabel) {
        img.rect(Math.max(0, tx - 2), y1, Math.max(0, tx + tw + 2), y1 + 11, BLACK);
        drawText(img, tx, y1 + 2, label, 1, labelColor);
      } else {
        drawText(img, tx, y1 + 4, label, 1, labelColor);
      }
    });
  }

  function gammaCheck(p, w, h) {
    const levels = p.levels ?? [172, 176, 180, 184, 188, 192, 196, 200];
    const img = new Img(w, h);
    for (let y = 1; y < h; y += 2) img.rect(0, y, w, y + 1, WHITE);
    const y0 = fdiv(h * 2, 5), y1 = fdiv(h * 3, 5);
    labelledPatches(img, levels.map((v) => [String(v), [v, v, v]]), y0, y1, WHITE, true);
    return img;
  }

  function colorDifference(p, w, h) {
    const base = rgbColor(p.base ?? [128, 128, 128]);
    const d = p.delta ?? 2;
    const img = new Img(w, h, base);
    const clamp = (v) => Math.min(255, Math.max(0, v));
    const items = [['GRAY', [d, d, d]], ['R', [d, 0, 0]], ['G', [0, d, 0]], ['B', [0, 0, d]]]
      .map(([label, dd]) => [label, base.map((v, i) => clamp(v + dd[i]))]);
    const labelColor = base[0] + base[1] + base[2] > 382 ? BLACK : WHITE;
    labelledPatches(img, items, fdiv(h * 3, 10), fdiv(h * 7, 10), labelColor, false);
    return img;
  }

  function stripeBands(p, w, h) {
    const bands = p.bands;
    const img = new Img(w, h);
    const n = bands.length;
    bands.forEach((b, i) => {
      const ya = fdiv(i * h, n), yb = fdiv((i + 1) * h, n);
      if (yb > ya) img.blit(pixelPattern(b, w, yb - ya), 0, ya);
    });
    return img;
  }

  function uniformGrid(p, w, h) {
    const img = new Img(w, h, rgbColor(p.background ?? [128, 128, 128]));
    grid(img, Math.max(4, p.spacingPx ?? 64), rgbColor(p.color ?? WHITE));
    return img;
  }

  function monoscope(p, w, h) {
    const layout = specs.monoscope;
    if (layout.schemaVersion !== 2) throw new Error('monoscope schemaVersion must be 2');
    const S = Math.min(w, h), g = fdiv(S, layout.cellDivisor);
    if (g < 1) throw new Unsupported(`monoscope needs at least ${layout.cellDivisor} pixels on its short side`);
    const cx = fdiv(w, 2), cy = fdiv(h, 2);
    const img = new Img(w, h, rgbColor(layout.background));
    const mod = (n, d) => ((n % d) + d) % d;
    const gridColor = rgbColor(layout.grid);
    for (let x = 0; x < w; x++) if (mod(x - cx, g) === 0) img.rect(x, 0, x + 1, h, gridColor);
    for (let y = 0; y < h; y++) if (mod(y - cy, g) === 0) img.rect(0, y, w, y + 1, gridColor);

    const t = Math.max(2, fdiv(g, 4));
    for (let y = 0; y < t; y++) for (let x = 0; x < w; x++) img.put(x, y, fdiv(x - cx, g) % 2 === 0 ? WHITE : BLACK);
    for (let y = h - t; y < h; y++) for (let x = 0; x < w; x++) img.put(x, y, fdiv(x - cx, g) % 2 === 0 ? WHITE : BLACK);
    for (let x = 0; x < t; x++) for (let y = 0; y < h; y++) img.put(x, y, fdiv(y - cy, g) % 2 === 0 ? WHITE : BLACK);
    for (let x = w - t; x < w; x++) for (let y = 0; y < h; y++) img.put(x, y, fdiv(y - cy, g) % 2 === 0 ? WHITE : BLACK);

    function drawCircleRing(px, py, radius, colorAt) {
      const lo = (2 * radius - 1) ** 2, hi = (2 * radius + 1) ** 2;
      for (let y = Math.max(0, py - radius - 2); y < Math.min(h, py + radius + 2); y++) {
        const Y = 2 * (y - py) + 1;
        for (let x = Math.max(0, px - radius - 2); x < Math.min(w, px + radius + 2); x++) {
          const X = 2 * (x - px) + 1, d2 = X * X + Y * Y;
          if (d2 >= lo && d2 < hi) img.put(x, y, typeof colorAt === 'function' ? colorAt(x, y) : colorAt);
        }
      }
    }

    const nx = fdiv(cx, g), ny = fdiv(cy, g), rc = fdiv(g * 7, 10), d = fdiv(rc * 7, 10);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const px = cx + sx * (nx - 1) * g, py = cy + sy * (ny - 1) * g;
      drawCircleRing(px, py, rc, WHITE);
      for (let i = -d; i <= d; i++) { img.put(px + i, py + i, WHITE); img.put(px - i, py + i, WHITE); }
    }

    const Rcells = layout.circleCells, landscape = w >= h;
    const n = landscape ? nx : ny, m = landscape ? ny : nx, bmax = fdiv(m - 3, 2);
    const blockSets = layout.blockSets;
    for (let c = 0; n - 3 - 2 * c >= Rcells; c++) {
      const k = n - 2 - 2 * c, contents = blockSets[c % blockSets.length];
      for (let b = -bmax; b <= bmax; b++) {
        const cells = contents[String(b)];
        if (!cells) continue;
        for (const side of [-1, 1]) {
          const px = landscape ? cx + side * k * g : cx + 2 * b * g;
          const py = landscape ? cy + 2 * b * g : cy + side * k * g;
          const corners = [[px - g, py - g], [px, py - g], [px - g, py], [px, py]];
          const e = g - 1;
          if (e <= 0) continue;
          cells.forEach((cell, i) => {
            const [x, y] = corners[i], x0 = x + 1, y0 = y + 1;
            if (Array.isArray(cell)) img.rect(x0, y0, x0 + e, y0 + e, rgbColor(cell));
            else img.blit(pixelPattern({ ...cell, colors: [BLACK, WHITE] }, e, e), x0, y0);
          });
        }
      }
    }

    const Rp = Rcells * g, bw = 2 * Rp, work = new Img(bw, bw, BLACK);
    for (const band of layout.bands) {
      const [r0, r1] = band.rows, y0 = (r0 + Rcells) * g, y1 = (r1 + Rcells) * g;
      if (band.type === 'fill') work.rect(0, y0, bw, y1, rgbColor(band.color));
      else if (band.type === 'renderer') work.blit(render(band.renderer, band.params ?? {}, bw, y1 - y0), 0, y0);
      else if (band.type === 'split') {
        work.rect(0, y0, Rp, y1, rgbColor(band.colors[0]));
        work.rect(Rp, y0, bw, y1, rgbColor(band.colors[1]));
      } else {
        const values = band.periods ?? band.levels ?? band.colors;
        values.forEach((value, i) => {
          const x0 = fdiv(i * bw, values.length), x1 = fdiv((i + 1) * bw, values.length);
          for (let x = x0; x < x1; x++) {
            const lx = x - x0;
            let color;
            if (band.type === 'burst') color = mod(2 * mod(lx, value), 2 * value) < value ? WHITE : BLACK;
            else if (band.type === 'levels') color = [value, value, value];
            else if (band.type === 'stripes') color = lx % 2 === 0 ? rgbColor(value) : BLACK;
            else throw new Error(`unknown monoscope band type ${band.type}`);
            work.rect(x, y0, x + 1, y1, color);
          }
        });
      }
      if (band.text !== undefined) {
        const scale = fdiv(S, layout.textScaleDivisor);
        if (scale >= 1) {
          const value = band.text.replaceAll('{W}', String(w)).replaceAll('{H}', String(h)).replaceAll('{ID}', String(p.id ?? 'D01'));
          drawText(work, Rp - fdiv(textWidth(value, scale), 2), fdiv(y0 + y1, 2) - fdiv(7 * scale, 2), value, scale, WHITE);
        }
      }
    }

    const circleX0 = cx - Rp, circleY0 = cy - Rp;
    for (let y = Math.max(0, circleY0); y < Math.min(h, circleY0 + bw); y++) {
      const Y = 2 * (y - cy) + 1;
      for (let x = Math.max(0, circleX0); x < Math.min(w, circleX0 + bw); x++) {
        const X = 2 * (x - cx) + 1;
        if (X * X + Y * Y < (2 * Rp) ** 2) {
          const src = ((y - circleY0) * bw + (x - circleX0)) * 4, dst = (y * w + x) * 4;
          img.data[dst] = work.data[src]; img.data[dst + 1] = work.data[src + 1]; img.data[dst + 2] = work.data[src + 2];
        }
      }
    }

    img.rect(cx - g, cy, cx, cy + 1, BLACK);
    img.rect(cx, cy, cx + g + 1, cy + 1, WHITE);
    img.rect(cx, cy - g, cx + 1, cy + g + 1, WHITE);
    drawCircleRing(cx, cy, g, (x) => x < cx ? BLACK : WHITE);
    drawCircleRing(cx, cy, Rp, WHITE);
    img.rect(0, 0, w, 1, WHITE); img.rect(0, h - 1, w, h, WHITE);
    img.rect(0, 0, 1, h, WHITE); img.rect(w - 1, 0, w, h, WHITE);
    return img;
  }

  const renderers = {
    monoscope, solid, colorBars, gradient, nearLevels, pixelPattern, text,
    gammaCheck, colorDifference, stripeBands, uniformGrid,
  };

  function render(name, params, w, h) {
    const fn = renderers[name];
    if (!fn) throw new Error(`unknown renderer ${name}`);
    return fn(params ?? {}, w, h);
  }

  return { render, drawText, textWidth, renderers: Object.keys(renderers) };
}
