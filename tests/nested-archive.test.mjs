// Archives inside archives, against the real @play198x/web: the shape of a
// TOSEC download (a ZIP holding an Amiga disk image) must open through to the
// files on the disk. Every fixture is built here in code — a stored ZIP from
// scripts/zip-fixture.mjs, an OFS disk from scripts/adf-fixture.mjs, an ANIM
// from scripts/anim-fixture.mjs — because no media lives in this repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { openNested, describeContainer, MAX_NESTING } from '../src/scripts/player.ts';
import { storedZip } from '../scripts/zip-fixture.mjs';
import { ofsDisk } from '../scripts/adf-fixture.mjs';
import { anim } from '../scripts/anim-fixture.mjs';

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve('@play198x/web/package.json'));
const wasmBytes = await readFile(path.join(pkgDir, 'play198x_web_bg.wasm'));
const { default: init, probe, Container } = await import(pathToFileURL(path.join(pkgDir, 'play198x_web.js')));
await init({ module_or_path: wasmBytes });

const disk = () => ofsDisk([{ name: 'flight.anim', bytes: anim({ frames: 3 }) }, { name: 'notes.txt', bytes: new TextEncoder().encode('hi') }]);

test('a disk image inside a ZIP opens through to the files on the disk', () => {
  const outer = new Container(storedZip([{ name: 'Flight (1989).adf', bytes: disk() }]), 'flight.zip');
  try {
    assert.equal(outer.kind, 'zip');
    const entry = outer.read('Flight (1989).adf');
    assert.equal(probe(entry), undefined, 'a disk image is not a media format');
    const nested = openNested(entry, 'Flight (1989).adf');
    assert.ok(nested, 'the disk opens as a container');
    try {
      assert.equal(nested.kind, 'adf');
      const paths = Array.from({ length: nested.entry_count }, (_, i) => nested.entry_path(i)).sort();
      assert.deepEqual(paths, ['flight.anim', 'notes.txt']);
      assert.equal(probe(nested.read('flight.anim'))?.format, 'anim');
    } finally {
      nested.free();
    }
  } finally {
    outer.free();
  }
});

test('a plain file or unreadable bytes are not a nested container', () => {
  assert.equal(openNested(new TextEncoder().encode('just words'), 'notes.txt'), undefined);
  assert.equal(openNested(new Uint8Array(0), 'empty'), undefined);
});

test('nested archives are labelled by what they hold, and only one level is opened', () => {
  assert.deepEqual(describeContainer('adf', 2), { route: 'archive', label: 'an Amiga disk image, 2 files', openable: true });
  assert.deepEqual(describeContainer('adf', 1), { route: 'archive', label: 'an Amiga disk image, 1 file', openable: true });
  assert.deepEqual(describeContainer('zip', 3), { route: 'archive', label: 'a ZIP archive, 3 entries', openable: true });
  assert.deepEqual(describeContainer('lha', 1), { route: 'archive', label: 'an LHA archive, 1 entry', openable: true });
  assert.equal(MAX_NESTING, 1);
});

test('an LHA archive opens, on its own or inside a ZIP', () => {
  // One stored file under the oldest kind of header.
  const header = [...Buffer.from('-lh0-\x04\0\0\0\x04\0\0\0\0\0\0\0\x20\0\x08tune.mod', 'latin1')];
  const sum = header.reduce((total, byte) => (total + byte) & 0xff, 0);
  const lha = Uint8Array.from([header.length, sum, ...header, ...Buffer.from('M.K.')]);

  const outer = new Container(storedZip([{ name: 'tunes.lha', bytes: lha }]), 'set.zip');
  const nested = openNested(outer.read('tunes.lha'), 'tunes.lha');
  try {
    assert.equal(nested.kind, 'lha');
    assert.equal(nested.entry_path(0), 'tune.mod');
    assert.equal(Buffer.from(nested.read('tune.mod')).toString(), 'M.K.');
  } finally {
    nested.free();
    outer.free();
  }
});
