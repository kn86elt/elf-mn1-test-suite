/** Deterministic pointer gesture recognizer. Time is supplied by the caller. */
export class GestureRecognizer {
  constructor({ tapMs = 300, longPressMs = 500, tapMovePx = 10, doubleTapPx = 30, flickPx = 40 } = {}) {
    this.tapMs = tapMs;
    this.longPressMs = longPressMs;
    this.tapMovePx = tapMovePx;
    this.doubleTapPx = doubleTapPx;
    this.flickPx = flickPx;
    this.press = null;
    this.pendingTap = null;
  }

  pointerDown(point, time) {
    const events = [];
    let doubleCandidate = null;
    if (this.pendingTap) {
      const elapsed = time - this.pendingTap.time;
      if (elapsed <= this.tapMs && distance(point, this.pendingTap.point) <= this.doubleTapPx) {
        doubleCandidate = this.pendingTap;
        this.pendingTap = null;
      } else {
        events.push('tap');
        this.pendingTap = null;
      }
    }
    this.press = { point: copy(point), time, moved: false, longPressed: false, doubleCandidate };
    return events;
  }

  pointerMove(point, _time) {
    if (!this.press) return [];
    const press = this.press;
    if (distance(point, press.point) >= this.tapMovePx) {
      press.moved = true;
      if (press.doubleCandidate) {
        press.doubleCandidate = null;
        return ['tap'];
      }
      return [];
    }
    return [];
  }

  pointerUp(point, time) {
    if (!this.press) return [];
    const movedEvents = [...this.pointerMove(point, time), ...this.advance(time)];
    const press = this.press;
    this.press = null;
    if (press.longPressed) return movedEvents;

    const dx = point.x - press.point.x;
    const dy = point.y - press.point.y;
    if (Math.abs(dy) >= this.flickPx && Math.abs(dy) > 1.5 * Math.abs(dx)) {
      return [...movedEvents, dy > 0 ? 'flickdown' : 'flickup'];
    }
    if (press.moved) return movedEvents;
    if (press.doubleCandidate) return [...movedEvents, 'doubletap'];
    this.pendingTap = { point: copy(press.point), time };
    return movedEvents;
  }

  pointerCancel() {
    if (this.press?.doubleCandidate) this.pendingTap = this.press.doubleCandidate;
    this.press = null;
  }

  reset() {
    this.press = null;
    this.pendingTap = null;
  }

  advance(time) {
    const events = [];
    if (this.press) {
      const press = this.press;
      if (!press.moved && !press.longPressed && time - press.time >= this.longPressMs) {
        if (press.doubleCandidate) {
          press.doubleCandidate = null;
          events.push('tap');
        }
        press.longPressed = true;
        events.push('longpress');
      }
    }
    if (this.pendingTap && time - this.pendingTap.time >= this.tapMs) {
      this.pendingTap = null;
      events.push('tap');
    }
    return events;
  }

  nextDeadline() {
    const deadlines = [];
    if (this.pendingTap) deadlines.push(this.pendingTap.time + this.tapMs);
    if (this.press && !this.press.moved && !this.press.longPressed) deadlines.push(this.press.time + this.longPressMs);
    return deadlines.length ? Math.min(...deadlines) : null;
  }
}

function copy(point) { return { x: point.x, y: point.y }; }
function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
