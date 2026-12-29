// Drives the real built page in a real browser and drops a synthetic
// ProTracker module on it — the one thing tests/probe-routing.test.mjs and
// friends cannot check, because they run @play198x/web under Node, not in a
// browser. player.ts's loadWasm() resolves its .wasm file with
// `new URL(..., import.meta.url)`, which only works the way a browser
// resolves it; a Vite asset path that 404s under real browser fetch is
// exactly the failure every node test in this repo would miss.
//
// No media on disk, ever: the module is built as a Uint8Array inside the
// page itself (see the page.evaluate() below), the same 1084-byte "M.K."
// shape tests/probe-routing.test.mjs already proves probes as ProTracker.
//
// This exercises the real drag-and-drop path, not the file-picker path:
// DropTarget.astro's `drop` handler is wired to the same onFile() the picker
// calls, so a real DragEvent with a DataTransfer holding a File covers the
// listener wiring the picker's `change` event cannot.
//
// Run against the built site (`npm run build` first), never src/ directly —
// the drop target's wasm loading is a property of the built asset graph.
//
// Serves dist/ via scripts/serve-dist.mjs rather than shelling out to
// `astro preview`: a first version spawned that CLI as a child process, and
// on every run it left an orphaned server bound to the port after the test
// finished — `astro preview` starts its own internal sub-process for the
// actual server, which does not share `spawn()`'s process group, so no
// signal sent to the CLI process killed it. That shared module is the same
// server scripts/a11y-sweep.mjs uses — this file used to carry its own,
// independently drifted copy; see serve-dist.mjs's own header comment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serveDist } from '../scripts/serve-dist.mjs';

const SITE_ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const DIST = join(SITE_ROOT, 'dist');

test('a dropped synthetic ProTracker module plays in the real, built page', async () => {
  if (!existsSync(DIST)) {
    throw new Error('player.spec: no dist/ — run `npm run build` first.');
  }

  const { server, baseUrl } = await serveDist(DIST);

  try {
    // Without this flag, a click dispatched by Playwright in headless
    // Chromium does not reliably count as the "user gesture" the Web Audio
    // spec requires before an AudioContext can produce sound — the click
    // lands, but audio.ts's playModule() never gets past constructing the
    // context. This is a test-environment concession, not something the
    // real page relies on: an actual visitor's click is a real gesture.
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      const page = await browser.newPage();
      // Named `consoleErrors` and not just `pageErrors`: `pageerror` alone
      // only catches an uncaught exception. audio.ts's own worklet-failure
      // path (see its 'error'/onprocessorerror handlers) reports through
      // `console.error`, not a thrown error — a broken worklet would leave
      // this array empty, and the assertion at the end of this test would
      // pass, if `console` messages weren't also collected here.
      const consoleErrors: string[] = [];
      page.on('pageerror', (error) => consoleErrors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') {
          consoleErrors.push(message.text());
        }
      });

      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForSelector('#drop-target');

      // Built entirely inside the browser: a minimal ProTracker module, 1084
      // bytes, 'M.K.' at offset 1080 — the same shape
      // tests/probe-routing.test.mjs already proves probes as ProTracker,
      // here dispatched as a real drop rather than handed to classify()
      // directly.
      await page.evaluate(() => {
        const bytes = new Uint8Array(1084);
        bytes.set([0x4d, 0x2e, 0x4b, 0x2e], 1080); // 'M.K.'
        const file = new File([bytes], 'synthetic.mod', { type: 'application/octet-stream' });

        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);

        const target = document.getElementById('drop-target');
        if (!target) {
          throw new Error('no #drop-target in the built page');
        }
        target.dispatchEvent(
          new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }),
        );
      });

      const audioPanel = page.locator('#audio-player-panel');
      await audioPanel.waitFor({ state: 'visible', timeout: 10_000 });

      await assert.doesNotReject(
        audioPanel.locator('#audio-name').filter({ hasText: 'synthetic.mod' }).waitFor(),
      );

      const format = await audioPanel.locator('#audio-format').textContent();
      assert.match(format ?? '', /ProTracker/, `expected a ProTracker identification, got "${format}"`);

      // Length is the song's duration now, not the file size — see
      // showAudioPlayer()'s doc. This fixture is a bare 1084-byte header:
      // the song-length byte is zero and no pattern follows the magic, so the
      // order table is empty and the timing walk has nothing to walk. That is
      // a real zero rather than a rounding one, and describeDuration() prints
      // it as 0:00 precisely so it cannot be confused with a song too short
      // to round up. A module with orders in it never reads 0:00.
      const length = await audioPanel.locator('#audio-length').textContent();
      assert.equal(length, '0:00', `expected an empty song's duration, got "${length}"`);

      // Four voices, from the module's own magic rather than assumed: `M.K.`
      // names a 4-channel module, and a binding that lost the field would
      // leave this blank rather than wrong.
      const voices = await audioPanel.locator('#audio-voices').textContent();
      assert.equal(voices, '4', `expected 4 voices, got "${voices}"`);

      // The transport: a visitor must see a way to start playback.
      const playButton = audioPanel.locator('#audio-play-button');
      await assert.doesNotReject(playButton.waitFor({ state: 'visible' }));
      assert.equal(await playButton.isEnabled(), true);

      // The point of this test: press Play and confirm the wasm player
      // actually plays the module, not just that a button for it exists.
      // This is what used to be missing — the test stopped at "the button
      // is visible and enabled" and never clicked it, so nothing in CI ever
      // exercised playModule(), the glue fetch, the worklet's
      // TextDecoder/TextEncoder polyfill, initSync inside the worklet,
      // ModulePlayer construction, or the 'ready' handshake — the least
      // standard, most fragile code in this repo.
      const positionEl = audioPanel.locator('#audio-position');
      const positionBeforePlay = (await positionEl.textContent()) ?? '';

      await playButton.click();

      // Fails with Playwright's own timeout error (naming the locator and
      // the wait) if the label never flips — no separate assertion needed.
      await playButton.filter({ hasText: 'Pause' }).waitFor({ timeout: 10_000 });

      const statusText = (await audioPanel.locator('#audio-status').textContent())?.trim() ?? '';
      assert.equal(statusText, '', `expected no playback error, got "${statusText}"`);

      // The worklet posts a position update only once it has actually
      // rendered past the start — waiting for the text to change (rather
      // than just checking it's non-empty) is what proves playback is
      // actually advancing, not just that the panel initialised its text.
      await page.waitForFunction(
        (before) => document.getElementById('audio-position')?.textContent !== before,
        positionBeforePlay,
        { timeout: 10_000 },
      );

      assert.deepEqual(consoleErrors, [], `page logged an error: ${consoleErrors.join('; ')}`);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('a dropped callable PSID plays through the real wasm worklet', async () => {
  if (!existsSync(DIST)) throw new Error('player.spec: no dist/ — run `npm run build` first.');
  const { server, baseUrl } = await serveDist(DIST);
  try {
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForSelector('#drop-target');

      await page.evaluate(() => {
        const bytes = new Uint8Array(0x7c + 28);
        bytes.set([0x50, 0x53, 0x49, 0x44], 0); // PSID
        bytes.set([0, 2, 0, 0x7c, 0x10, 0, 0x10, 0, 0x10, 1, 0, 1, 0, 1], 4);
        bytes.set(new TextEncoder().encode('Browser SID'), 0x16);
        // init: RTS; play: program voice 1 and master volume, then RTS.
        bytes.set(
          [
            0x60, 0xa9, 0x00, 0x8d, 0x00, 0xd4, 0xa9, 0x10, 0x8d, 0x01, 0xd4, 0xa9, 0x21,
            0x8d, 0x04, 0xd4, 0xa9, 0xf0, 0x8d, 0x05, 0xd4, 0xa9, 0x0f, 0x8d, 0x18, 0xd4, 0x60,
          ],
          0x7c,
        );
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], 'browser.sid', { type: 'application/octet-stream' }));
        document
          .getElementById('drop-target')
          ?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      });

      const panel = page.locator('#audio-player-panel');
      await panel.waitFor({ state: 'visible', timeout: 10_000 });
      assert.match((await panel.locator('#audio-format').textContent()) ?? '', /SID/);
      assert.equal(await panel.locator('#audio-title').textContent(), 'Browser SID');
      assert.equal(await panel.locator('#audio-voices').textContent(), '3');

      const play = panel.locator('#audio-play-button');
      await play.click();
      await play.filter({ hasText: 'Pause' }).waitFor({ timeout: 10_000 });
      await page.waitForFunction(
        () => /frame [1-9]/.test(document.getElementById('audio-position')?.textContent ?? ''),
        undefined,
        { timeout: 10_000 },
      );
      assert.equal((await panel.locator('#audio-status').textContent())?.trim(), '');
      assert.deepEqual(errors, [], `page logged an error: ${errors.join('; ')}`);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('a dropped NES tune plays, with a strip for each of its five channels', async () => {
  if (!existsSync(DIST)) throw new Error('player.spec: no dist/ — run `npm run build` first.');
  const { server, baseUrl } = await serveDist(DIST);
  try {
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForSelector('#drop-target');

      await page.evaluate(() => {
        // init: hold 440 Hz on the first pulse, then RTS. play: that RTS.
        const code = [
          0xa9, 0xbf, 0x8d, 0x00, 0x40, 0xa9, 0xfd, 0x8d, 0x02, 0x40, 0xa9, 0x00, 0x8d, 0x03, 0x40, 0x60,
        ];
        const bytes = new Uint8Array(0x80 + code.length);
        // Three songs, starting with the second.
        bytes.set([0x4e, 0x45, 0x53, 0x4d, 0x1a, 1, 3, 2, 0, 0x80, 0, 0x80, 15, 0x80], 0);
        bytes.set(new TextEncoder().encode('Browser NES'), 0x0e);
        bytes.set(new TextEncoder().encode('<?>'), 0x2e);
        bytes.set(new TextEncoder().encode('2026 Nobody'), 0x4e);
        bytes.set(code, 0x80);
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], 'browser.nsf', { type: 'application/octet-stream' }));
        document
          .getElementById('drop-target')
          ?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      });

      const panel = page.locator('#audio-player-panel');
      await panel.waitFor({ state: 'visible', timeout: 10_000 });
      assert.match((await panel.locator('#audio-format').textContent()) ?? '', /NES tune/);
      assert.equal(await panel.locator('#audio-title').textContent(), 'Browser NES');
      assert.equal(await panel.locator('#audio-voices').textContent(), '5');
      assert.equal((await panel.locator('#audio-by').textContent())?.trim(), '2026 Nobody');
      const strips = panel.locator('#tune-strips > li');
      assert.equal(await strips.count(), 5);
      assert.match((await strips.nth(2).textContent()) ?? '', /Triangle/);

      const play = panel.locator('#audio-play-button');
      await play.click();
      await play.filter({ hasText: 'Pause' }).waitFor({ timeout: 10_000 });
      await page.waitForFunction(
        () => /frame [1-9]/.test(document.getElementById('audio-position')?.textContent ?? ''),
        undefined,
        { timeout: 10_000 },
      );
      assert.match((await strips.first().textContent()) ?? '', /A-4/);
      assert.equal((await panel.locator('#audio-status').textContent())?.trim(), '');
      assert.deepEqual(errors, [], `page logged an error: ${errors.join('; ')}`);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('a dropped Game Boy tune plays, with a strip for each of its four channels', async () => {
  if (!existsSync(DIST)) throw new Error('player.spec: no dist/ — run `npm run build` first.');
  const { server, baseUrl } = await serveDist(DIST);
  try {
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForSelector('#drop-target');

      await page.evaluate(() => {
        // init: hold 440 Hz on the first pulse, then RET. play: that RET.
        const code = [
          0x3e, 0xf0, 0xe0, 0x12, 0x3e, 0xd6, 0xe0, 0x13, 0x3e, 0x86, 0xe0, 0x14, 0xc9,
        ];
        const bytes = new Uint8Array(0x70 + code.length);
        // Three songs, starting with the second.
        bytes.set([0x47, 0x42, 0x53, 1, 3, 2, 0, 0x40, 0, 0x40, 12, 0x40, 0xfe, 0xff], 0);
        bytes.set(new TextEncoder().encode('Browser Boy'), 0x10);
        bytes.set(new TextEncoder().encode('?'), 0x30);
        bytes.set(new TextEncoder().encode('2026 Nobody'), 0x50);
        bytes.set(code, 0x70);
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], 'browser.gbs', { type: 'application/octet-stream' }));
        document
          .getElementById('drop-target')
          ?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      });

      const panel = page.locator('#audio-player-panel');
      await panel.waitFor({ state: 'visible', timeout: 10_000 });
      assert.match((await panel.locator('#audio-format').textContent()) ?? '', /Game Boy tune/);
      assert.equal(await panel.locator('#audio-title').textContent(), 'Browser Boy');
      assert.equal(await panel.locator('#audio-voices').textContent(), '4');
      assert.equal((await panel.locator('#audio-by').textContent())?.trim(), '2026 Nobody');
      const strips = panel.locator('#tune-strips > li');
      assert.equal(await strips.count(), 4);
      assert.match((await strips.nth(2).textContent()) ?? '', /Wave/);

      const play = panel.locator('#audio-play-button');
      await play.click();
      await play.filter({ hasText: 'Pause' }).waitFor({ timeout: 10_000 });
      await page.waitForFunction(
        () => /frame [1-9]/.test(document.getElementById('audio-position')?.textContent ?? ''),
        undefined,
        { timeout: 10_000 },
      );
      assert.match((await strips.first().textContent()) ?? '', /A-4/);
      assert.equal((await panel.locator('#audio-status').textContent())?.trim(), '');
      assert.deepEqual(errors, [], `page logged an error: ${errors.join('; ')}`);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('a dropped Atari tune for two sound chips plays, and its second song ends', async () => {
  if (!existsSync(DIST)) throw new Error('player.spec: no dist/ — run `npm run build` first.');
  const { server, baseUrl } = await serveDist(DIST);
  try {
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForSelector('#drop-target');

      await page.evaluate(() => {
        // init: hold 440 Hz on the first chip's first channel, then RTS. play: that RTS.
        const code = [0xa9, 71, 0x8d, 0x00, 0xd2, 0xa9, 0xa8, 0x8d, 0x01, 0xd2, 0x60];
        const header = [
          'SAP', 'AUTHOR "Nobody"', 'NAME "Browser Atari"', 'DATE "2026"', 'SONGS 2', 'STEREO',
          'TYPE B', 'INIT 2000', 'PLAYER 200A', 'TIME 01:05 LOOP', 'TIME 00:01', '',
        ];
        const text = new TextEncoder().encode(header.join('\r\n'));
        const bytes = new Uint8Array([...text, 0xff, 0xff, 0x00, 0x20, 0x0a, 0x20, ...code]);
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], 'browser.sap', { type: 'application/octet-stream' }));
        document
          .getElementById('drop-target')
          ?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      });

      const panel = page.locator('#audio-player-panel');
      await panel.waitFor({ state: 'visible', timeout: 10_000 });
      assert.match((await panel.locator('#audio-format').textContent()) ?? '', /Atari 8-bit tune/);
      assert.equal(await panel.locator('#audio-title').textContent(), 'Browser Atari');
      assert.equal(await panel.locator('#audio-voices').textContent(), '8');
      assert.equal((await panel.locator('#audio-by').textContent())?.trim(), 'Nobody, 2026');
      const strips = panel.locator('#tune-strips > li');
      assert.equal(await strips.count(), 8);
      assert.match((await strips.nth(4).textContent()) ?? '', /R1/);

      assert.equal(await panel.locator('#audio-length').textContent(), '1:05, then loops');

      const play = panel.locator('#audio-play-button');
      await play.click();
      await play.filter({ hasText: 'Pause' }).waitFor({ timeout: 10_000 });
      await page.waitForFunction(
        () => /frame [1-9]/.test(document.getElementById('audio-position')?.textContent ?? ''),
        undefined,
        { timeout: 10_000 },
      );
      assert.match((await strips.first().textContent()) ?? '', /A-4/);
      assert.equal((await panel.locator('#audio-status').textContent())?.trim(), '');
      await panel.locator('#audio-song').selectOption('1');
      assert.equal(await panel.locator('#audio-length').textContent(), '0:01');
      await play.filter({ hasText: 'Pause' }).waitFor({ timeout: 10_000 });
      await play.filter({ hasText: /Play/ }).waitFor({ timeout: 10_000 });
      assert.deepEqual(errors, [], `page logged an error: ${errors.join('; ')}`);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('a dropped SNES tune plays through eight channels, then ends', async () => {
  if (!existsSync(DIST)) throw new Error('player.spec: no dist/ — run `npm run build` first.');
  const { server, baseUrl } = await serveDist(DIST);
  try {
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForSelector('#drop-target');

      await page.evaluate(() => {
        const bytes = new Uint8Array(0x10200);
        const put = (at: number, data: string | number[]) =>
          bytes.set(typeof data === 'string' ? new TextEncoder().encode(data) : data, at);
        put(0, 'SNES-SPC700 Sound File Data v0.30');
        put(0x26, [0x02]);
        put(0x2e, 'Browser SNES');
        put(0x4e, 'A Game');
        put(0xa9, '1');
        put(0xac, '500');
        put(0xb1, 'Nobody');
        // A branch to itself, then a square wave for the third channel to hold.
        put(0x300, [0x2f, 0xfe]);
        put(0x1100, [0x00, 0x11, 0x00, 0x11]);
        put(0x1200, [0xb3, 0x77, 0x77, 0x77, 0x77, 0x99, 0x99, 0x99, 0x99]);
        put(0x10120, [0x40, 0x40, 0x00, 0x04, 0x00, 0x00, 0x00, 0x7f]);
        for (const [register, value] of [[0x0c, 0x7f], [0x1c, 0x7f], [0x4c, 0x04], [0x5d, 0x10], [0x6c, 0x20]]) {
          put(0x10100 + register, [value]);
        }
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], 'browser.spc', { type: 'application/octet-stream' }));
        document
          .getElementById('drop-target')
          ?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      });

      const panel = page.locator('#audio-player-panel');
      await panel.waitFor({ state: 'visible', timeout: 10_000 });
      assert.match((await panel.locator('#audio-format').textContent()) ?? '', /SNES tune/);
      assert.equal(await panel.locator('#audio-title').textContent(), 'Browser SNES');
      assert.equal(await panel.locator('#audio-voices').textContent(), '8');
      assert.equal((await panel.locator('#audio-by').textContent())?.trim(), 'Nobody, A Game');
      const strips = panel.locator('#tune-strips > li');
      assert.equal(await strips.count(), 8);
      assert.match((await strips.nth(4).textContent()) ?? '', /5/);

      assert.equal(await panel.locator('#audio-length').textContent(), '0:02');

      const play = panel.locator('#audio-play-button');
      await play.click();
      await play.filter({ hasText: 'Pause' }).waitFor({ timeout: 10_000 });
      await page.waitForFunction(
        () => /frame [1-9]/.test(document.getElementById('audio-position')?.textContent ?? ''),
        undefined,
        { timeout: 10_000 },
      );
      assert.equal((await panel.locator('#audio-status').textContent())?.trim(), '');
      await play.filter({ hasText: /Play/ }).waitFor({ timeout: 10_000 });
      assert.deepEqual(errors, [], `page logged an error: ${errors.join('; ')}`);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
