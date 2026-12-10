// One-key run order keeps every test available by hash, while next/prev stay
// inside the selected category. Each test's steps follow its catalog sequence.

import { testSteps } from './catalog.js';

export class Flow {
  /** @param {object[]} tests  catalog tests in run order */
  constructor(tests) {
    this.items = tests.map((test) => ({ test, steps: testSteps(test) }));
  }

  /** Position of a test id (first step when stepIndex is omitted or out of range); null if unknown. */
  find(id, stepIndex = 0) {
    const ti = this.items.findIndex((it) => it.test.id === id);
    if (ti < 0) return null;
    const si = Number.isInteger(stepIndex) && stepIndex >= 0 && stepIndex < this.items[ti].steps.length ? stepIndex : 0;
    return { ti, si };
  }

  at(pos) {
    const it = this.items[pos.ti];
    const before = this.items.slice(0, pos.ti)
      .filter((x) => x.test.category === it.test.category)
      .reduce((n, x) => n + x.steps.length, 0);
    return {
      test: it.test, step: it.steps[pos.si], stepCount: it.steps.length,
      index: before + pos.si, total: this.count(it.test.category),
    };
  }

  /** Next step, ending after the last step of this category. */
  next(pos) {
    if (pos.si + 1 < this.items[pos.ti].steps.length) return { ti: pos.ti, si: pos.si + 1 };
    const next = this.items[pos.ti + 1];
    return next?.test.category === this.items[pos.ti].test.category
      ? { ti: pos.ti + 1, si: 0 }
      : { done: true, category: this.items[pos.ti].test.category };
  }

  /** Previous step; null at the first step of a category. From done, its last step. */
  prev(pos) {
    if (pos.done) return this.last(pos.category);
    if (pos.si > 0) return { ti: pos.ti, si: pos.si - 1 };
    const previous = this.items[pos.ti - 1];
    if (previous?.test.category === this.items[pos.ti].test.category) {
      return { ti: pos.ti - 1, si: previous.steps.length - 1 };
    }
    return null;
  }

  /** First step of the following test, unless it crosses a category. */
  nextTest(pos) {
    const next = this.items[pos.ti + 1];
    return next?.test.category === this.items[pos.ti].test.category
      ? { ti: pos.ti + 1, si: 0 }
      : { done: true, category: this.items[pos.ti].test.category };
  }

  /** First step of this test or the previous same-category test. */
  prevTest(pos) {
    if (pos.done) {
      const last = this.items.map((it, ti) => ({ it, ti })).filter(({ it }) => it.test.category === pos.category).at(-1);
      return last ? { ti: last.ti, si: 0 } : null;
    }
    if (pos.si > 0) return { ti: pos.ti, si: 0 };
    const previous = this.items[pos.ti - 1];
    return previous?.test.category === this.items[pos.ti].test.category ? { ti: pos.ti - 1, si: 0 } : null;
  }

  last(category) {
    const ti = this.items.map((it, index) => ({ it, index }))
      .filter(({ it }) => it.test.category === category).at(-1)?.index;
    if (ti === undefined) return null;
    return { ti, si: this.items[ti].steps.length - 1 };
  }

  count(category) {
    return this.items.filter((it) => it.test.category === category)
      .reduce((n, it) => n + it.steps.length, 0);
  }
}
