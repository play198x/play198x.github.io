// Drops archives that hold disk images on the real built page: the shape of
// a TOSEC download. A ZIP holding one Amiga disk should open straight into
// it, a ZIP holding several should list them, and nesting deeper than one
// archive inside another should be refused with a reason rather than loop.
//
// Fixtures are built in Node from the shared builders in scripts/ and handed
// to the page as bytes; no media is committed. Run against the built site
// (`npm run build` first), as tests/player.spec.ts explains.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { serveDist } from '../scripts/serve-dist.mjs';
import { storedZip } from '../scripts/zip-fixture.mjs';
import { ofsDisk } from '../scripts/adf-fixture.mjs';
import { anim } from '../scripts/anim-fixture.mjs';
import { storedLha } from '../scripts/lha-fixture.mjs';

const SITE_ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const DIST = join(SITE_ROOT, 'dist');

async function withPage(body: (page: Page) => Promise<void>): Promise<void> {
  if (!existsSync(DIST)) throw new Error('nested-archive.spec: no dist/ — run `npm run build` first.');
  const { server, baseUrl } = await serveDist(DIST);
  try {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForSelector('#drop-target');
      await body(page);
      assert.deepEqual(errors, [], `page logged an error: ${errors.join('; ')}`);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function drop(page: Page, name: string, bytes: Uint8Array): Promise<void> {
  await page.evaluate(
    ({ name, data }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(data)], name, { type: 'application/octet-stream' }));
      document
        .getElementById('drop-target')
        ?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    },
    { name, data: Array.from(bytes) },
  );
}

const status = (page: Page) => page.locator('#drop-target-status');

test('a TOSEC-shaped ZIP holding one disk with one animation plays it straight away', async () => {
  await withPage(async (page) => {
    const disk = ofsDisk([{ name: 'flight.anim', bytes: anim({ frames: 30, reltime: 2, height: 8 }) }]);
    await drop(page, 'Flight (1989)(Someone).zip', storedZip([{ name: 'Flight (1989)(Someone).adf', bytes: disk }]));
    await page.locator('#player-source').filter({ hasText: 'flight.anim' }).waitFor({ timeout: 10_000 });
    assert.equal(await page.locator('#player-format').textContent(), 'Amiga IFF ANIM animation');
    await page.locator('#anim-status').filter({ hasText: 'Playing' }).waitFor();
  });
});

test('a disk with several files is listed after going inside it', async () => {
  await withPage(async (page) => {
    const disk = ofsDisk([
      { name: 'flight.anim', bytes: anim({ frames: 5, height: 8 }) },
      { name: 'readme', bytes: new TextEncoder().encode('words') },
    ]);
    await drop(page, 'disk.zip', storedZip([{ name: 'disk.adf', bytes: disk }]));
    await status(page).filter({ hasText: 'disk.adf, inside disk.zip, is an Amiga disk image with 2 files' }).waitFor({ timeout: 10_000 });
    const rows = page.locator('#archive-entries .archive-entry-button');
    assert.equal(await rows.count(), 2);
    await rows.filter({ hasText: 'flight.anim' }).click();
    await page.locator('#anim-controls').waitFor({ state: 'visible' });
  });
});

test('a ZIP holding several disks lists them, and a disk opens from the list', async () => {
  await withPage(async (page) => {
    const one = ofsDisk([{ name: 'one.anim', bytes: anim({ frames: 5, height: 8 }) }], 'One');
    const two = ofsDisk([{ name: 'a', bytes: new Uint8Array(1) }, { name: 'b', bytes: new Uint8Array(1) }], 'Two');
    await drop(page, 'set.zip', storedZip([{ name: 'Disk 1.adf', bytes: one }, { name: 'Disk 2.adf', bytes: two }]));
    const rows = page.locator('#archive-entries .archive-entry-button');
    await rows.first().waitFor({ timeout: 10_000 });
    assert.match((await rows.nth(0).textContent()) ?? '', /Disk 1\.adf an Amiga disk image, 1 file/);
    assert.match((await rows.nth(1).textContent()) ?? '', /Disk 2\.adf an Amiga disk image, 2 files/);
    assert.equal(await rows.nth(0).isEnabled(), true);
    await rows.nth(0).click();
    await page.locator('#player-source').filter({ hasText: 'one.anim' }).waitFor({ timeout: 10_000 });
    await page.locator('#anim-status').filter({ hasText: 'Playing' }).waitFor();
  });
});

test('nesting deeper than one archive inside another is refused, not followed', async () => {
  await withPage(async (page) => {
    // A ZIP inside a ZIP inside a ZIP: each holds one entry, so a player that
    // followed lone entries without a bound would keep going.
    const disk = ofsDisk([{ name: 'deep.anim', bytes: anim({ frames: 3, height: 8 }) }]);
    const inner = storedZip([{ name: 'disk.adf', bytes: disk }]);
    const middle = storedZip([{ name: 'inner.zip', bytes: inner }]);
    await drop(page, 'outer.zip', storedZip([{ name: 'middle.zip', bytes: middle }]));
    await status(page).filter({ hasText: 'no deeper' }).waitFor({ timeout: 10_000 });
    assert.match((await status(page).textContent()) ?? '', /^inner\.zip is an archive inside an archive inside outer\.zip/);
    assert.equal(await page.locator('#player-panel').isHidden(), true);
  });
});

/** Two seconds of YM5: A-4 on channel B, then the A above it. */
function ym(title: string): Uint8Array {
  const number = (value: number) => [value >>> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255];
  const text = (it: string) => [...new TextEncoder().encode(it)];
  const bytes = [...text('YM5!LeOnArD!'), ...number(100), ...number(0), 0, 0, ...number(2_000_000), 0, 50];
  bytes.push(...number(0), 0, 0, ...text(`${title}\0Nobody\0Test\0`));
  for (let frame = 0; frame < 100; frame += 1) {
    bytes.push(0, 0, ...(frame < 50 ? [28, 1] : [142, 0]), 0, 0, 0, 0x3d, 0, 15, 0, 0, 0, 0xff, 0, 0);
  }
  return new Uint8Array(bytes);
}

test('a YM tune in its own LHA archive plays, and its slider moves it', async () => {
  await withPage(async (page) => {
    await drop(page, 'Harbour Lights.ym', storedLha('HARBOUR.BIN', ym('Harbour')));
    const panel = page.locator('#audio-player-panel');
    await panel.locator('#audio-title').filter({ hasText: 'Harbour' }).waitFor({ timeout: 10_000 });
    assert.equal(await panel.locator('#audio-name').textContent(), 'Harbour Lights.ym');
    assert.equal((await panel.locator('#audio-by').textContent())?.trim(), 'Nobody, Test');
    assert.equal(await panel.locator('#audio-length').textContent(), '0:02, then loops');
    const strips = panel.locator('#tune-strips > li');
    assert.equal(await strips.count(), 3);

    const slider = panel.locator('input[type=range]');
    assert.equal(await slider.isVisible(), true);
    await slider.evaluate((it: HTMLInputElement) => {
      it.value = '1100';
      it.dispatchEvent(new Event('input', { bubbles: true }));
      it.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const play = panel.locator('#audio-play-button');
    await play.click();
    await strips.nth(1).filter({ hasText: 'A-5' }).waitFor({ timeout: 10_000 });
  });
});

test('a ZIP of YM tunes lists each as a tune, and keeps the list', async () => {
  await withPage(async (page) => {
    const tunes = ['One', 'Two'].map((it) => ({ name: `${it}.ym`, bytes: storedLha('X.BIN', ym(it)) }));
    await drop(page, 'tunes.zip', storedZip(tunes));
    const rows = page.locator('#archive-entries .archive-entry-button');
    await rows.first().waitFor({ timeout: 10_000 });
    assert.match((await rows.nth(1).textContent()) ?? '', /Two\.ym a YM tune/);
    await rows.nth(1).click();
    await page.locator('#audio-title').filter({ hasText: 'Two' }).waitFor({ timeout: 10_000 });
    assert.equal(await page.locator('#audio-name').textContent(), 'Two.ym');
    assert.equal(await rows.count(), 2);
  });
});
