// AnimationPlayback against the real @play198x/web Animation, on a fake
// clock: every timestamp is stated, so each test says exactly when a frame
// is due and checks the controller shows it then — no real time passes, and
// no browser is involved. The animation's own timing is the decoder's; what
// is tested here is the scheduling around it: playing, pausing, looping,
// hiding, restarting, and stopping for good.
//
// The ANIM files are built in code (see anim()), as everywhere in this repo:
// no media is committed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { AnimationPlayback } from '../src/scripts/animation.ts';
import { classify, describeEntry } from '../src/scripts/player.ts';

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve('@play198x/web/package.json'));
const wasmBytes = await readFile(path.join(pkgDir, 'play198x_web_bg.wasm'));
const { default: init, Animation, probe } = await import(pathToFileURL(path.join(pkgDir, 'play198x_web.js')));
await init({ module_or_path: wasmBytes });

const JIFFY = 1000 / 60;

function chunk(id, payload) {
  const out = new Uint8Array(8 + payload.length + (payload.length % 2));
  out.set(new TextEncoder().encode(id), 0);
  new DataView(out.buffer).setUint32(4, payload.length);
  out.set(payload, 8);
  return out;
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const form = (kind, children) => chunk('FORM', concat(new TextEncoder().encode(kind), children));

/** A 16×1 one-plane ANIM with `frames` frames, each delta held `reltime`
 * jiffies. Frame n has byte column 0 set to n, so frames differ. */
function anim(frames, reltime) {
  const bmhd = new Uint8Array(20);
  const view = new DataView(bmhd.buffer);
  view.setUint16(0, 16);
  view.setUint16(2, 1);
  bmhd[8] = 1;
  bmhd[14] = 10;
  bmhd[15] = 11;
  view.setUint16(16, 16);
  view.setUint16(18, 1);
  const parts = [
    form('ILBM', concat(chunk('BMHD', bmhd), chunk('CMAP', new Uint8Array([0, 0, 0, 255, 255, 255])), chunk('BODY', new Uint8Array(2)))),
  ];
  for (let n = 1; n < frames; n += 1) {
    const anhd = new Uint8Array(40);
    anhd[0] = 5;
    new DataView(anhd.buffer).setUint32(14, reltime);
    const dlta = new Uint8Array(64 + 5);
    new DataView(dlta.buffer).setUint32(0, 64);
    dlta.set([1, 0, 1, n & 0xff, 0], 64);
    parts.push(form('ILBM', concat(chunk('ANHD', anhd), chunk('DLTA', dlta))));
  }
  return form('ANIM', concat(...parts));
}

/** A scheduler driven by hand: `run(time)` fires whatever is queued. */
function fakeScheduler() {
  let next = 1;
  const queued = new Map();
  return {
    request(callback) {
      const handle = next++;
      queued.set(handle, callback);
      return handle;
    },
    cancel(handle) {
      queued.delete(handle);
    },
    run(time) {
      const callbacks = [...queued.values()];
      queued.clear();
      for (const callback of callbacks) callback(time);
    },
    get pending() {
      return queued.size;
    },
    /** The callbacks queued now, kept even if later cancelled. */
    snapshot() {
      return [...queued.values()];
    },
  };
}

function setup(frames = 4, reltime = 2) {
  const source = new Animation(anim(frames, reltime));
  const scheduler = fakeScheduler();
  let draws = 0;
  const states = [];
  const playback = new AnimationPlayback(source, () => (draws += 1), scheduler, (s) => states.push(s));
  return { source, scheduler, playback, states, draws: () => draws };
}

test('an animation routes to the animation path, and is openable from a list', () => {
  const bytes = anim(2, 1);
  const probed = probe(bytes);
  const result = classify(probed, bytes.length);
  assert.equal(result.route, 'animation');
  assert.match(result.message, /Amiga IFF ANIM animation/);
  assert.equal(describeEntry(probe(bytes), bytes.length).openable, true);
});

test('it draws the first frame at once and plays nothing until told', () => {
  const { scheduler, states, draws } = setup();
  assert.equal(draws(), 1);
  assert.deepEqual(states.at(-1), { frame: 1, frames: 4, mode: 'paused' });
  assert.equal(scheduler.pending, 0);
});

test('frames show when due, measured from the scheduler\'s own clock', () => {
  const { scheduler, playback, states } = setup(4, 2);
  playback.play();
  scheduler.run(1000); // first callback only records the time
  assert.equal(states.at(-1).frame, 1);
  scheduler.run(1000 + JIFFY);
  assert.equal(states.at(-1).frame, 1);
  scheduler.run(1000 + 2 * JIFFY + 0.01);
  assert.equal(states.at(-1).frame, 2);
  // A late callback catches up rather than losing time.
  scheduler.run(1000 + 6 * JIFFY + 0.02);
  assert.equal(states.at(-1).frame, 4);
});

test('pausing stops the clock, and the paused time is not played back', () => {
  const { scheduler, playback, states } = setup(4, 2);
  playback.play();
  scheduler.run(0);
  playback.pause();
  assert.equal(states.at(-1).mode, 'paused');
  assert.equal(scheduler.pending, 0);
  playback.play();
  scheduler.run(60_000); // a minute later: only starts the clock again
  assert.equal(states.at(-1).frame, 1);
  scheduler.run(60_000 + 2 * JIFFY + 0.01);
  assert.equal(states.at(-1).frame, 2);
});

test('hidden time is not played back either, and play resumes when shown', () => {
  const { scheduler, playback, states } = setup(4, 2);
  playback.play();
  scheduler.run(0);
  playback.setHidden(true);
  assert.equal(scheduler.pending, 0, 'nothing is scheduled while hidden');
  playback.setHidden(false);
  scheduler.run(30_000);
  assert.equal(states.at(-1).frame, 1);
  assert.equal(states.at(-1).mode, 'playing');
  scheduler.run(30_000 + 2 * JIFFY + 0.01);
  assert.equal(states.at(-1).frame, 2);
});

test('with looping off it finishes on the last frame and stops scheduling', () => {
  const { scheduler, playback, states } = setup(3, 1);
  playback.setLoop(false);
  playback.play();
  scheduler.run(0);
  scheduler.run(10 * JIFFY);
  assert.deepEqual(states.at(-1), { frame: 3, frames: 3, mode: 'finished' });
  assert.equal(scheduler.pending, 0);
  playback.play(); // Play on a finished animation starts it again
  assert.equal(states.at(-1).frame, 1);
  assert.equal(states.at(-1).mode, 'playing');
});

test('with looping on it holds the last frame for its own time, then starts over', () => {
  const { scheduler, playback, states } = setup(3, 3);
  playback.play();
  scheduler.run(0);
  scheduler.run(6 * JIFFY + 0.01); // frames 2 and 3 both due
  assert.equal(states.at(-1).frame, 3);
  assert.equal(states.at(-1).mode, 'playing', 'a loop waiting is still playing');
  scheduler.run(8 * JIFFY);
  assert.equal(states.at(-1).frame, 3, 'not yet: the last frame is held 3 jiffies');
  scheduler.run(9 * JIFFY + 0.02);
  assert.equal(states.at(-1).frame, 1);
  scheduler.run(12 * JIFFY + 0.03);
  assert.equal(states.at(-1).frame, 2);
});

test('restart returns to the first frame and keeps playing or paused', () => {
  const { scheduler, playback, states } = setup(4, 1);
  playback.play();
  scheduler.run(0);
  scheduler.run(2 * JIFFY + 0.01);
  playback.restart();
  assert.deepEqual(states.at(-1), { frame: 1, frames: 4, mode: 'playing' });
  playback.pause();
  playback.restart();
  assert.deepEqual(states.at(-1), { frame: 1, frames: 4, mode: 'paused' });
});

test('a forced speed replaces the file\'s timing, and 0 restores it', () => {
  const { source, scheduler, playback, states } = setup(4, 2);
  playback.setSpeed(6);
  assert.equal(source.frameJiffies, 6);
  playback.play();
  scheduler.run(0);
  scheduler.run(5 * JIFFY);
  assert.equal(states.at(-1).frame, 1);
  scheduler.run(6 * JIFFY + 0.01);
  assert.equal(states.at(-1).frame, 2);
  playback.setSpeed(0);
  assert.equal(source.frameJiffies, 2);
});

test('a single frame has nothing to play', () => {
  const { scheduler, playback, states } = setup(1, 1);
  playback.play();
  assert.equal(scheduler.pending, 0);
  assert.equal(states.at(-1).mode, 'finished');
});

test('disposing stops for good and frees the animation; a queued callback does nothing', () => {
  const { source, scheduler, playback, draws } = setup(4, 1);
  playback.play();
  scheduler.run(0);
  const drawn = draws();
  // The controller's own queued callback, fired after disposal as if
  // cancelAnimationFrame had lost a race: it must touch nothing, least of
  // all the freed wasm object, which would throw.
  const queued = scheduler.snapshot();
  assert.equal(queued.length, 1);
  playback.dispose();
  assert.equal(scheduler.pending, 0);
  for (const callback of queued) callback(10 * JIFFY);
  assert.equal(draws(), drawn);
  playback.play();
  playback.restart();
  playback.dispose();
  assert.throws(() => source.frameIndex, 'the wasm object has been freed');
});
