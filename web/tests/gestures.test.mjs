import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GestureRecognizer } from '../src/ui/gestures.js';

const point = (x = 0, y = 0) => ({ x, y });

test('a single tap is emitted after the 300 ms double-tap window', () => {
  const input = new GestureRecognizer();
  input.pointerDown(point(), 0);
  assert.deepEqual(input.pointerUp(point(), 10), []);
  assert.deepEqual(input.advance(309), []);
  assert.deepEqual(input.advance(310), ['tap']);
});

test('two taps within 300 ms and 30 px emit only a double tap', () => {
  const input = new GestureRecognizer();
  input.pointerDown(point(), 0);
  input.pointerUp(point(), 10);
  input.pointerDown(point(30, 0), 300);
  assert.deepEqual(input.pointerUp(point(30, 0), 310), ['doubletap']);
  assert.deepEqual(input.advance(1000), []);
});

test('a second tap farther than 30 px emits two taps', () => {
  const input = new GestureRecognizer();
  input.pointerDown(point(), 0);
  input.pointerUp(point(), 10);
  assert.deepEqual(input.pointerDown(point(31, 0), 200), ['tap']);
  input.pointerUp(point(31, 0), 210);
  assert.deepEqual(input.advance(510), ['tap']);
});

test('cancelling a possible second tap preserves the first single tap', () => {
  const input = new GestureRecognizer();
  input.pointerDown(point(), 0);
  input.pointerUp(point(), 10);
  input.pointerDown(point(), 100);
  input.pointerCancel();
  assert.equal(input.nextDeadline(), 310);
  assert.deepEqual(input.advance(309), []);
  assert.deepEqual(input.advance(310), ['tap']);
});

test('a 500 ms stationary hold fires before pointer up and never becomes a tap', () => {
  const input = new GestureRecognizer();
  input.pointerDown(point(), 100);
  assert.deepEqual(input.advance(599), []);
  assert.deepEqual(input.advance(600), ['longpress']);
  assert.deepEqual(input.pointerUp(point(), 650), []);
  assert.deepEqual(input.advance(1000), []);
});

test('movement of 10 px cancels a long press and tap', () => {
  const input = new GestureRecognizer();
  input.pointerDown(point(), 0);
  assert.deepEqual(input.pointerMove(point(10, 0), 100), []);
  assert.deepEqual(input.advance(600), []);
  assert.deepEqual(input.pointerUp(point(10, 0), 610), []);
});

test('a 40 px downward movement is a downward flick', () => {
  const input = new GestureRecognizer();
  input.pointerDown(point(), 0);
  assert.deepEqual(input.pointerUp(point(0, 40), 100), ['flickdown']);
  assert.deepEqual(input.advance(500), []);
});
