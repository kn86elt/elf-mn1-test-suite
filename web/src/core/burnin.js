export function Cell(w, h, noise) {
  return Math.max(noise ? 8 : 1, Math.floor(Math.min(w, h) / (noise ? 64 : 8)));
}

export function Pattern(x, y, cell, pattern) {
  const row = pattern === "checker" ? Math.floor(y / cell) : 0;
  return ((Math.floor(x / cell) + row) & 1) * 255;
}

function random(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

export function Noise(k, count, invert = false) {
  const pixels = new Uint8Array(count);
  const next = random(Math.imul(0x9e3779b9, k + 1));
  for (let i = 0; i < count; i++) pixels[i] = ((next() >>> 31) ^ Number(invert)) * 255;
  return pixels;
}

/** Pixels cut from the left and the top of the grid, so that the borders of the cells do not stay in one place.
 *  Both pictures of pair k share it. The grid needs one more column and row. */
export function Offset(k, cell) {
  const next = random(Math.imul(0x85ebca6b, k + 1));
  return [next() % cell, next() % cell];
}

export function Color(method, t, p, gray) {
  const index = Math.floor(t / p);
  if (method === "rgb") {
    return [[255,0,0], [0,255,0], [0,0,255], [255,255,255], [0,0,0]][index % 5];
  }
  let v = 0;
  if (method === "blackWhite") v = index % 2 ? 0 : 255;
  if (method === "gray") v = gray;
  if (method === "sweep") {
    const x = (t % p) / p;
    v = Math.round(255 * (x < 0.5 ? 2*x : 2-2*x));
  }
  return [v, v, v];
}

export class Run {
  constructor(id, seconds) {
    this.id = id;
    this.seconds = seconds;
    this.elapsed = 0;
    this.checking = this.done = false;
    this.grayIndex = 1;
  }

  advance(deltaSeconds) {
    if (this.checking || this.done) return;
    this.elapsed += Math.max(0, deltaSeconds);
    if (this.seconds && this.elapsed >= this.seconds) {
      this.elapsed = this.seconds;
      this.done = true;
      if (this.id === "U01") this.toggle();
    }
  }

  toggle() {
    this.checking = !this.checking;
    this.grayIndex = 1;
    if (!this.checking && this.id === "U01" && this.done) {
      this.elapsed = 0;
      this.done = false;
    }
  }

  shift(direction) {
    if (this.checking) this.grayIndex = Math.max(0, Math.min(2, this.grayIndex - direction));
  }
}
