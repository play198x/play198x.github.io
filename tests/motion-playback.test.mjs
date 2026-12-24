// MotionPlayback against the real @play198x/web Motion, on a fake clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { MotionPlayback } from '../src/scripts/motion.ts';

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve('@play198x/web/package.json'));
const wasmBytes = await readFile(path.join(pkgDir, 'play198x_web_bg.wasm'));
const { default: init, Motion } = await import(pathToFileURL(path.join(pkgDir, 'play198x_web.js')));
await init({ module_or_path: wasmBytes });

/** A Spectrum screen, white on blue, whose first cell flashes. */
function flashing() {
  const bytes = new Uint8Array(6912).fill(0xf0, 0, 6144).fill(0b00001111, 6144);
  bytes[6144] |= 0x80;
  return bytes;
}

function setup() {
  let queued;
  const seen = [];
  const changes = [];
  const motion = Motion.open(flashing(), 'scr');
  const playback = new MotionPlayback(
    motion,
    () => seen.push(motion.rgba[2]),
    { request: (callback) => ((queued = callback), 1), cancel: () => (queued = undefined) },
    (moving) => changes.push(moving),
  );
  const run = (time) => {
    const callback = queued;
    queued = undefined;
    callback?.(time);
  };
  return { playback, seen, changes, run, waiting: () => queued !== undefined };
}

test('a flashing screen swaps every 16 Spectrum frames, and goes back when stopped', () => {
  const { playback, seen, changes, run, waiting } = setup();
  assert.equal(waiting(), false);
  playback.toggle();
  run(1000);
  run(1319);
  assert.equal(seen.length, 0);
  run(1320);
  assert.equal(seen.length, 1);
  playback.toggle();
  assert.equal(seen.length, 2);
  assert.equal(waiting(), false);
  assert.deepEqual(changes, [false, true, false]);
});

test('time spent hidden is not counted', () => {
  const { playback, seen, run, waiting } = setup();
  playback.setMoving(true);
  run(0);
  playback.setHidden(true);
  assert.equal(waiting(), false);
  playback.setHidden(false);
  run(60_320);
  assert.equal(seen.length, 0);
  run(60_640);
  assert.equal(seen.length, 1);
});

test('nothing runs after dispose', () => {
  const { playback, waiting } = setup();
  playback.setMoving(true);
  playback.dispose();
  playback.dispose();
  assert.equal(waiting(), false);
  playback.toggle();
  assert.equal(waiting(), false);
});

test('a still picture has no motion', () => {
  const still = flashing();
  still[6144] = 0b00001111;
  assert.equal(Motion.open(still, 'scr'), undefined);
});
