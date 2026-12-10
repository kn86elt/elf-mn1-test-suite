"""Reference implementation of the 2D test patterns.

Every renderer is a pure function of (params, width, height) that returns an
(H, W, 3) uint8 array of 8-bit sRGB code values. All geometry uses integer
arithmetic so that the JavaScript (web/src/display/patterns.js) and the future
Unity C# implementation can reproduce the output bit-exactly. The algorithms
are documented in docs/wiki/10-Pattern-Algorithms.md; keep the three in sync.
"""

from __future__ import annotations

import numpy as np

from .spec import load_json

BLACK = (0, 0, 0)
WHITE = (255, 255, 255)


class Unsupported(Exception):
    """The pattern cannot be drawn faithfully at this size."""


# --------------------------------------------------------------------------
# helpers


def _canvas(w: int, h: int, color=BLACK) -> np.ndarray:
    if w <= 0 or h <= 0:
        raise Unsupported(f"empty target {w}x{h}")
    img = np.empty((h, w, 3), dtype=np.uint8)
    img[:, :] = color
    return img


def _rgb(c) -> tuple[int, int, int]:
    r, g, b = (int(v) for v in c)
    for v in (r, g, b):
        if not 0 <= v <= 255:
            raise ValueError(f"color component out of range: {c}")
    return r, g, b


def _put(img: np.ndarray, x: int, y: int, color) -> None:
    h, w = img.shape[:2]
    if 0 <= x < w and 0 <= y < h:
        img[y, x] = color


# --------------------------------------------------------------------------
# bitmap text


_FONT = None


def font():
    global _FONT
    if _FONT is None:
        _FONT = load_json("specs/font5x7.json")
    return _FONT


def text_width(text: str, scale: int) -> int:
    f = font()
    n = len(text)
    return 0 if n == 0 else (n * f["advance"] - (f["advance"] - f["glyphWidth"])) * scale


def draw_text(img: np.ndarray, x: int, y: int, text: str, scale: int, color) -> None:
    f = font()
    glyphs = f["glyphs"]
    h, w = img.shape[:2]
    for i, ch in enumerate(text):
        if f.get("lowercase") == "toUpper":
            ch = ch.upper()
        rows = glyphs.get(ch, glyphs[f["fallback"]])
        gx = x + i * f["advance"] * scale
        for ry, row in enumerate(rows):
            for rx, bit in enumerate(row):
                if bit != "#":
                    continue
                px0 = gx + rx * scale
                py0 = y + ry * scale
                xa, xb = max(px0, 0), min(px0 + scale, w)
                ya, yb = max(py0, 0), min(py0 + scale, h)
                if xa < xb and ya < yb:
                    img[ya:yb, xa:xb] = color


# --------------------------------------------------------------------------
# renderers


def solid(p, w, h):
    return _canvas(w, h, _rgb(p["color"]))


COLOR_BAR_ORDER = [
    (1, 1, 1), (1, 1, 0), (0, 1, 1), (0, 1, 0),
    (1, 0, 1), (1, 0, 0), (0, 0, 1), (0, 0, 0),
]


def color_bars(p, w, h):
    level = int(p.get("level", 255))
    img = _canvas(w, h)
    idx = (np.arange(w) * 8) // w
    for i, mask in enumerate(COLOR_BAR_ORDER):
        img[:, idx == i] = tuple(level * m for m in mask)
    return img


def _ramp_values(n_cols: int, steps: int) -> np.ndarray:
    x = np.arange(n_cols, dtype=np.int64)
    if steps == 0:  # continuous, endpoints included
        if n_cols < 2:
            raise Unsupported("continuous ramp needs at least 2 columns")
        return (2 * x * 255 + (n_cols - 1)) // (2 * (n_cols - 1))
    if steps < 2 or steps > 256:
        raise ValueError("steps must be 0 or 2..256")
    if n_cols < steps:
        raise Unsupported(f"{steps} steps need at least {steps} columns, have {n_cols}")
    k = (x * steps) // n_cols
    return (2 * k * 255 + (steps - 1)) // (2 * (steps - 1))


CHANNEL_MASK = {"gray": (1, 1, 1), "red": (1, 0, 0), "green": (0, 1, 0), "blue": (0, 0, 1)}


def gradient(p, w, h):
    steps = int(p.get("steps", 0))
    channel = p.get("channel", "gray")
    v = _ramp_values(w, steps).astype(np.uint8)
    img = _canvas(w, h)
    if channel == "all":
        rows = (np.arange(h) * 4) // h
        for i, ch in enumerate(("gray", "red", "green", "blue")):
            m = CHANNEL_MASK[ch]
            sel = rows == i
            for c in range(3):
                img[sel, :, c] = v[None, :] * m[c]
        return img
    m = CHANNEL_MASK[channel]
    for c in range(3):
        img[:, :, c] = v[None, :] * m[c]
    return img


NEAR_RANGES = {"black": 0, "white": 223}
NEAR_COUNT = 33


def _near_band(img, y0, y1, start):
    w = img.shape[1]
    v = (start + (np.arange(w) * NEAR_COUNT) // w).astype(np.uint8)
    img[y0:y1, :, :] = v[None, :, None]


def near_levels(p, w, h):
    rng = p.get("range", "both")
    if w < NEAR_COUNT:
        raise Unsupported(f"near levels need at least {NEAR_COUNT} columns")
    img = _canvas(w, h)
    if rng == "both":
        mid = h // 2
        _near_band(img, 0, mid, NEAR_RANGES["black"])
        _near_band(img, mid, h, NEAR_RANGES["white"])
    else:
        _near_band(img, 0, h, NEAR_RANGES[rng])
    return img


def pixel_pattern(p, w, h):
    period = int(p.get("periodPx", 2))
    if period < 2 or period % 2:
        raise ValueError("periodPx must be an even number >= 2")
    n = period // 2
    c0, c1 = (_rgb(c) for c in p.get("colors", [BLACK, WHITE]))
    x = np.arange(w)[None, :]
    y = np.arange(h)[:, None]
    o = p.get("orientation", "vertical")
    if o == "vertical":
        idx = (x // n) % 2 + 0 * y
    elif o == "horizontal":
        idx = (y // n) % 2 + 0 * x
    elif o == "checker":
        idx = (x // n + y // n) % 2
    elif o == "diagonal":
        idx = ((x + y) // n) % 2
    else:
        raise ValueError(f"unknown orientation {o}")
    img = _canvas(w, h, c0)
    img[idx == 1] = c1
    return img


TEXT_SAMPLE = "THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789"
_R, _G, _B = (255, 0, 0), (0, 255, 0), (0, 0, 255)
_C, _M, _Y = (0, 255, 255), (255, 0, 255), (255, 255, 0)
TEXT_LINES = {
    "whiteOnBlack": (BLACK, (1, 1, 2, 3, 4, 6, 8), (WHITE,)),
    "blackOnWhite": (WHITE, (1, 1, 2, 3, 4, 6, 8), (BLACK,)),
    "color": (BLACK, (1, 1, 2, 3), (_R, _G, _B, _C, _M, _Y)),
}
TEXT_MARGIN = 4


def text(p, w, h):
    mode = p.get("mode", "whiteOnBlack")
    bg, scales, colors = TEXT_LINES[mode]
    sample = p.get("text", TEXT_SAMPLE)
    unit = sample + "  "
    img = _canvas(w, h, bg)
    y = TEXT_MARGIN
    i = 0
    while True:
        scale = scales[i % len(scales)]
        color = colors[i % len(colors)]
        if y + 7 * scale > h - TEXT_MARGIN:
            break
        n = (w - 2 * TEXT_MARGIN + scale) // (6 * scale)
        if n > 0:
            line = "".join(unit[j % len(unit)] for j in range(n))
            draw_text(img, TEXT_MARGIN, y, line, scale, color)
        y += 8 * scale + TEXT_MARGIN
        i += 1
        if i % len(scales) == 0:
            for row in (y, y + 2, y + 4):
                if row < h - TEXT_MARGIN and w - TEXT_MARGIN > TEXT_MARGIN:
                    img[row, TEXT_MARGIN:w - TEXT_MARGIN] = WHITE if mode == "color" else colors[0]
            y += 8
    return img


def gamma_check(p, w, h):
    levels = [int(v) for v in p.get("levels", [172, 176, 180, 184, 188, 192, 196, 200])]
    n = len(levels)
    img = _canvas(w, h)
    # 1px horizontal black/white lines: spatial mean = 50% linear light
    img[1::2, :] = WHITE
    y0, y1 = (h * 2) // 5, (h * 3) // 5
    for k, v in enumerate(levels):
        xa = ((2 * k + 1) * w) // (2 * n + 1)
        xb = ((2 * k + 2) * w) // (2 * n + 1)
        img[y0:y1, xa:xb] = (v, v, v)
        label = str(v)
        tx = xa + ((xb - xa) - text_width(label, 1)) // 2
        img[y1:y1 + 11, max(0, tx - 2):max(0, tx + text_width(label, 1) + 2)] = BLACK
        draw_text(img, tx, y1 + 2, label, 1, WHITE)
    return img


def color_difference(p, w, h):
    base = _rgb(p.get("base", [128, 128, 128]))
    d = int(p.get("delta", 2))
    img = _canvas(w, h, base)
    patches = [("GRAY", (d, d, d)), ("R", (d, 0, 0)), ("G", (0, d, 0)), ("B", (0, 0, d))]
    n = len(patches)
    y0, y1 = (h * 3) // 10, (h * 7) // 10
    for k, (label, dd) in enumerate(patches):
        xa = ((2 * k + 1) * w) // (2 * n + 1)
        xb = ((2 * k + 2) * w) // (2 * n + 1)
        c = tuple(min(255, max(0, base[i] + dd[i])) for i in range(3))
        img[y0:y1, xa:xb] = c
        tx = xa + ((xb - xa) - text_width(label, 1)) // 2
        draw_text(img, tx, y1 + 4, label, 1, BLACK if sum(base) > 382 else WHITE)
    return img


def stripe_bands(p, w, h):
    bands = p["bands"]
    img = _canvas(w, h)
    n = len(bands)
    for i, b in enumerate(bands):
        ya, yb = (i * h) // n, ((i + 1) * h) // n
        if yb > ya:
            img[ya:yb] = pixel_pattern(b, w, yb - ya)
    return img


def uniform_grid(p, w, h):
    img = _canvas(w, h, _rgb(p.get("background", [128, 128, 128])))
    spacing = max(4, int(p.get("spacingPx", 64)))
    color = _rgb(p.get("color", WHITE))
    _grid(img, spacing, color)
    return img


def _grid(img, spacing, color):
    h, w = img.shape[:2]
    cx, cy = w // 2, h // 2
    xs = (np.arange(w) - cx) % spacing == 0
    ys = (np.arange(h) - cy) % spacing == 0
    img[:, xs] = color
    img[ys, :] = color


# --------------------------------------------------------------------------
# monoscope


def monoscope(p, w, h):
    layout = load_json("specs/monoscope.json")
    if layout.get("schemaVersion") != 2:
        raise ValueError("monoscope schemaVersion must be 2")
    if w <= 0 or h <= 0:
        raise Unsupported(f"empty target {w}x{h}")
    S = min(w, h)
    g = S // int(layout["cellDivisor"])
    if g < 1:
        raise Unsupported(f"monoscope needs at least {layout['cellDivisor']} pixels on its short side")
    cx, cy = w // 2, h // 2
    bg, grid = _rgb(layout["background"]), _rgb(layout["grid"])
    img = _canvas(w, h, bg)
    xs, ys = np.arange(w), np.arange(h)
    img[:, (xs - cx) % g == 0] = grid
    img[(ys - cy) % g == 0, :] = grid

    t = max(2, g // 4)
    marks = np.where((((xs - cx) // g) % 2 == 0)[:, None], WHITE, BLACK)
    img[:t, :] = marks
    img[h - t:, :] = marks
    side_marks = np.where((((ys - cy) // g) % 2 == 0)[:, None], WHITE, BLACK)
    img[:, :t] = side_marks[:, None]
    img[:, w - t:] = side_marks[:, None]

    def draw_ring(px, py, radius, color):
        x0, x1 = max(0, px - radius - 2), min(w, px + radius + 2)
        y0, y1 = max(0, py - radius - 2), min(h, py + radius + 2)
        xr = 2 * (np.arange(x0, x1) - px) + 1
        for yy in range(y0, y1):
            yr = 2 * (yy - py) + 1
            d2 = xr * xr + yr * yr
            mask = (d2 >= (2 * radius - 1) ** 2) & (d2 < (2 * radius + 1) ** 2)
            img[yy, x0:x1][mask] = color

    nx, ny = cx // g, cy // g
    rc = (g * 7) // 10
    d = (rc * 7) // 10
    for sx in (-1, 1):
        for sy in (-1, 1):
            px, py = cx + sx * (nx - 1) * g, cy + sy * (ny - 1) * g
            draw_ring(px, py, rc, WHITE)
            for i in range(-d, d + 1):
                _put(img, px + i, py + i, WHITE)
                _put(img, px - i, py + i, WHITE)

    block_sets = layout["blockSets"]
    R = int(layout["circleCells"])
    landscape = w >= h
    n, m = (nx, ny) if landscape else (ny, nx)
    bmax = (m - 3) // 2
    c = 0
    while n - 3 - 2 * c >= R:
        k = n - 2 - 2 * c
        contents = block_sets[c % len(block_sets)]
        for b in range(-bmax, bmax + 1):
            cells = contents.get(str(b))
            if cells is None:
                continue
            for side in (-1, 1):
                px, py = ((cx + side * k * g, cy + 2 * b * g) if landscape
                          else (cx + 2 * b * g, cy + side * k * g))
                corners = ((px - g, py - g), (px, py - g), (px - g, py), (px, py))
                e = g - 1
                if e <= 0:
                    continue
                for (x0, y0), cell in zip(corners, cells):
                    x0, y0 = x0 + 1, y0 + 1
                    if isinstance(cell, dict):
                        patch = pixel_pattern({"periodPx": cell["periodPx"],
                                               "orientation": cell["orientation"],
                                               "colors": [BLACK, WHITE]}, e, e)
                        x1, y1 = x0 + e, y0 + e
                        xa, xb, ya, yb = max(0, x0), min(w, x1), max(0, y0), min(h, y1)
                        if xa < xb and ya < yb:
                            img[ya:yb, xa:xb] = patch[ya - y0:yb - y0, xa - x0:xb - x0]
                    else:
                        color = _rgb(cell)
                        xa, xb, ya, yb = max(0, x0), min(w, x0 + e), max(0, y0), min(h, y0 + e)
                        if xa < xb and ya < yb:
                            img[ya:yb, xa:xb] = color
        c += 1

    Rp = R * g
    bw = 2 * Rp
    work = _canvas(bw, bw, BLACK)
    for band in layout["bands"]:
        r0, r1 = band["rows"]
        y0, y1 = (r0 + R) * g, (r1 + R) * g
        kind = band["type"]
        if kind == "fill":
            work[y0:y1, :] = _rgb(band["color"])
        elif kind == "renderer":
            work[y0:y1, :] = RENDERERS[band["renderer"]](band.get("params", {}), bw, y1 - y0)
        elif kind == "split":
            mid = Rp
            work[y0:y1, :mid] = _rgb(band["colors"][0])
            work[y0:y1, mid:] = _rgb(band["colors"][1])
        else:
            values = band.get("periods", band.get("levels", band.get("colors")))
            for i, value in enumerate(values):
                x0, x1 = (i * bw) // len(values), ((i + 1) * bw) // len(values)
                lx = np.arange(x1 - x0)
                if kind == "burst":
                    p0 = int(value)
                    patch = np.where((2 * (lx % p0) < p0)[:, None], WHITE, BLACK)
                elif kind == "levels":
                    v = int(value)
                    patch = np.full((x1 - x0, 3), (v, v, v), dtype=np.uint8)
                elif kind == "stripes":
                    patch = np.where((lx % 2 == 0)[:, None], _rgb(value), BLACK)
                else:
                    raise ValueError(f"unknown monoscope band type {kind}")
                work[y0:y1, x0:x1] = patch[None, :, :] if patch.ndim == 2 else patch[None, :, :]
        if "text" in band:
            scale = S // int(layout["textScaleDivisor"])
            if scale >= 1:
                s = band["text"].replace("{W}", str(w)).replace("{H}", str(h)).replace("{ID}", str(p.get("id", "D01")))
                tw = text_width(s, scale)
                draw_text(work, Rp - tw // 2, (y0 + y1) // 2 - (7 * scale) // 2, s, scale, WHITE)

    circle_x0, circle_y0 = cx - Rp, cy - Rp
    xx = 2 * (np.arange(max(0, circle_x0), min(w, circle_x0 + bw)) - cx) + 1
    for y in range(max(0, circle_y0), min(h, circle_y0 + bw)):
        yy = 2 * (y - cy) + 1
        mask = xx * xx + yy * yy < (2 * Rp) ** 2
        if mask.any():
            x0 = max(0, circle_x0)
            xIndices = np.arange(x0, min(w, circle_x0 + bw))
            img[y, xIndices[mask]] = work[y - circle_y0, xIndices[mask] - circle_x0]

    img[cy, max(0, cx - g):max(0, min(w, cx))] = BLACK
    img[cy, max(0, cx):min(w, cx + g + 1)] = WHITE
    img[max(0, cy - g):min(h, cy + g + 1), cx] = WHITE
    x0, x1 = max(0, cx - g - 2), min(w, cx + g + 2)
    for y in range(max(0, cy - g - 2), min(h, cy + g + 2)):
        X = 2 * (np.arange(x0, x1) - cx) + 1
        Y = 2 * (y - cy) + 1
        d2 = X * X + Y * Y
        mask = (d2 >= (2 * g - 1) ** 2) & (d2 < (2 * g + 1) ** 2)
        img[y, x0:x1][mask & (np.arange(x0, x1) < cx)] = BLACK
        img[y, x0:x1][mask & (np.arange(x0, x1) >= cx)] = WHITE
    draw_ring(cx, cy, Rp, WHITE)
    img[0, :] = WHITE
    img[h - 1, :] = WHITE
    img[:, 0] = WHITE
    img[:, w - 1] = WHITE
    return img


RENDERERS = {
    "monoscope": monoscope,
    "solid": solid,
    "colorBars": color_bars,
    "gradient": gradient,
    "nearLevels": near_levels,
    "pixelPattern": pixel_pattern,
    "text": text,
    "gammaCheck": gamma_check,
    "colorDifference": color_difference,
    "stripeBands": stripe_bands,
    "uniformGrid": uniform_grid,
}


def render(renderer: str, params: dict, w: int, h: int) -> np.ndarray:
    try:
        fn = RENDERERS[renderer]
    except KeyError:
        raise ValueError(f"unknown renderer {renderer!r}") from None
    return fn(params, w, h)
