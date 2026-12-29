// Pure unit tests for the two decision functions the archive entry list and
// the file-size gate rest on — no DOM, no wasm. Both take plain data in and
// hand plain data back, so they're exercised directly with fixture values,
// the same way tests/probe-routing.test.mjs exercises classify().
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { describeEntry, sizeError, MAX_CONTAINER_BYTES } from '../src/scripts/player.ts';

test('an image-format entry is openable, with a friendly label', () => {
  const result = describeEntry({ format: 'scr', confidence: 'certain' }, 6912);

  assert.equal(result.route, 'image');
  assert.equal(result.openable, true);
  assert.match(result.label, /ZX Spectrum SCREEN\$/);
});

test('a probable (not certain) image entry says so in its label', () => {
  const result = describeEntry({ format: 'scr', confidence: 'probable' }, 6912);

  assert.equal(result.openable, true);
  assert.match(result.label, /^probably /);
});

test('an audio-format entry is openable, with a friendly label', () => {
  const result = describeEntry({ format: 'protracker', confidence: 'certain' }, 1084);

  assert.equal(result.route, 'audio');
  assert.equal(result.openable, true);
  assert.match(result.label, /ProTracker module/);
});

test('a SID entry is routed to the shared audio player', () => {
  const result = describeEntry({ format: 'sid', confidence: 'certain' }, 4096);
  assert.equal(result.route, 'audio');
  assert.equal(result.openable, true);
  assert.match(result.label, /SID/);
});

test('Atari ST pictures are openable, with a friendly label', () => {
  const degas = describeEntry({ format: 'degas', confidence: 'probable' }, 32_034);
  assert.equal(degas.route, 'image');
  assert.match(degas.label, /^probably an Atari ST DEGAS/);
  const neochrome = describeEntry({ format: 'neochrome', confidence: 'probable' }, 32_128);
  assert.equal(neochrome.route, 'image');
  assert.match(neochrome.label, /NEOchrome/);
});

test('an NES entry is routed to the shared audio player', () => {
  const result = describeEntry({ format: 'nsf', confidence: 'certain' }, 4096);
  assert.equal(result.route, 'audio');
  assert.equal(result.openable, true);
  assert.match(result.label, /NES tune/);
});

test('a Game Boy entry is routed to the shared audio player', () => {
  const result = describeEntry({ format: 'gbs', confidence: 'certain' }, 4096);
  assert.equal(result.route, 'audio');
  assert.equal(result.openable, true);
  assert.match(result.label, /Game Boy tune/);
});

test('an Atari 8-bit entry is routed to the shared audio player', () => {
  const result = describeEntry({ format: 'sap', confidence: 'certain' }, 4096);
  assert.equal(result.route, 'audio');
  assert.equal(result.openable, true);
  assert.match(result.label, /Atari 8-bit tune/);
});

test('an SNES entry is routed to the shared audio player', () => {
  const result = describeEntry({ format: 'spc', confidence: 'certain' }, 66_048);
  assert.equal(result.route, 'audio');
  assert.equal(result.openable, true);
  assert.match(result.label, /SNES tune/);
});

test('a YM entry is routed to the shared audio player', () => {
  const result = describeEntry({ format: 'ym', confidence: 'certain' }, 4096);
  assert.equal(result.route, 'audio');
  assert.match(result.label, /YM tune/);
});

test('a probable (not certain) audio entry says so in its label', () => {
  const result = describeEntry({ format: 'protracker', confidence: 'probable' }, 1084);

  assert.equal(result.openable, true);
  assert.match(result.label, /^probably /);
});

test('a recognised-but-unrouted format is named but not openable', () => {
  const result = describeEntry({ format: 'made-up-format', confidence: 'certain' }, 42);

  assert.equal(result.route, 'unknown');
  assert.equal(result.openable, false);
  assert.match(result.label, /made-up-format/);
});

test('no probe match at all is not openable, with a generic label', () => {
  const result = describeEntry(undefined, 3);

  assert.equal(result.route, 'unknown');
  assert.equal(result.openable, false);
  assert.match(result.label, /unrecognised format/);
});

test('sizeError allows a file exactly at the 64 MiB container limit', () => {
  assert.equal(sizeError(MAX_CONTAINER_BYTES), undefined);
  assert.equal(sizeError(1024), undefined);
});

test('sizeError refuses a file one byte over the limit, naming both sizes', () => {
  const message = sizeError(MAX_CONTAINER_BYTES + 1);

  assert.ok(message);
  assert.match(message, /64 MiB/);
});

test('sizeError names a large refused file in human units', () => {
  const twoGiB = 2 * 1024 * 1024 * 1024;
  const message = sizeError(twoGiB);

  assert.ok(message);
  assert.match(message, /2 GiB/);
});

test('sizeError does not say a refused file matches the limit it exceeds', () => {
  // describeSize() rounds anything ≥10 units to a whole number, so a file
  // one byte over the 64 MiB limit rounds to the same "64 MiB" as the limit
  // itself — "That file is 64 MiB — this player only opens files up to 64
  // MiB" reads as a contradiction. sizeError() falls back to an exact byte
  // count whenever that collision would happen.
  const message = sizeError(MAX_CONTAINER_BYTES + 1);

  assert.ok(message);
  assert.match(message, /67,108,865 bytes/);
  assert.doesNotMatch(message, /That file is 64 MiB/);
});
