// The parts of the tune display that are plain sums, checked without a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellText, clock, noteName, steadyStart } from '../src/scripts/tune-view.ts';

test('notes are written as trackers write them', () => {
  assert.equal(noteName(0), '');
  assert.equal(noteName(1), 'C-0');
  assert.equal(noteName(13), 'C-1');
  assert.equal(noteName(48), 'B-3');
  assert.equal(noteName(58), 'A-4');
});

test('a pattern cell always takes ten characters', () => {
  assert.equal(cellText(0, 0, 0, 0), '... .. ...');
  assert.equal(cellText(22, 2, 0, 0), 'A-1 02 ...');
  assert.equal(cellText(0, 0, 0, 0x37), '... .. 037');
  assert.equal(cellText(37, 31, 0xc, 0x40), 'C-3 31 C40');
});

test('times round down, so a tune never shows past its end', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(59_999), '0:59');
  assert.equal(clock(69_120), '1:09');
});

test('a steady wave is drawn from the same point of its cycle each time', () => {
  const wave = (shift) => Float32Array.from({ length: 512 }, (_, i) => Math.sin((i + shift) / 10) + 0.5);
  for (const shift of [3, 7, 23, 41]) {
    const points = wave(shift);
    const start = steadyStart(points);
    assert.ok(points[start - 1] < 0.51 && points[start] >= 0.49 && points[start] > points[start - 1], `shift ${shift} starts at ${start}`);
  }
  assert.equal(steadyStart(new Float32Array(512)), 0);
});
