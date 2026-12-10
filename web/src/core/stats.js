// Frame-interval statistics (p50/p95/p99, drops) from requestAnimationFrame timestamps.

export class FrameStats {
  constructor(capacity = 4096) {
    this.capacity = capacity;
    this.reset();
  }

  reset() {
    this.intervals = [];
    this.last = null;
    this.startedAt = null;
  }

  tick(t) {
    if (this.startedAt === null) this.startedAt = t;
    if (this.last !== null) {
      this.intervals.push(t - this.last);
      if (this.intervals.length > this.capacity) this.intervals.shift();
    }
    this.last = t;
  }

  summary() {
    const n = this.intervals.length;
    if (n === 0) return null;
    const s = [...this.intervals].sort((a, b) => a - b);
    const q = (p) => s[Math.min(n - 1, Math.floor(p * n))];
    const p50 = q(0.5);
    const drops = this.intervals.filter((d) => d > p50 * 1.5).length;
    return {
      frames: n,
      durationSec: (this.last - this.startedAt) / 1000,
      fps: 1000 / p50,
      p50Ms: p50, p95Ms: q(0.95), p99Ms: q(0.99), maxMs: s[n - 1],
      drops,
    };
  }
}
