// Waits before opening the next step by itself. Independent of the UI and the clock;
// unity/Assets/TestSuite/Core/AutoAdvance.cs behaves the same.

export const AUTO_ADVANCE_DELAY_MS = 1000;

export class AutoAdvance {
  constructor(delayMs = AUTO_ADVANCE_DELAY_MS) {
    this.delayMs = delayMs;
    this.enabled = false;
    this.since = null;
  }

  /** Start the wait over (the user changed something). */
  restart() { this.since = null; }

  /** Call repeatedly; true once when the next step should open. */
  update(nowMs, ended, blocked) {
    if (!this.enabled || !ended || blocked) { this.since = null; return false; }
    this.since ??= nowMs;
    if (nowMs - this.since < this.delayMs) return false;
    this.since = null;
    return true;
  }
}
