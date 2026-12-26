// Drives the real built page in a real browser with Amiga ANIM files built
// inside the page — no media on disk — and checks what a visitor would: that
// an animation opens and plays, that the transport works by mouse and
// keyboard, that reduced motion opens it paused, that a hidden tab stops the
// clock, that an unsupported file is named, and that dropping something else
// stops the animation for good.
//
// Run against the built site (`npm run build` first), as tests/player.spec.ts
// does, for the same reason: the wasm is loaded the way the built asset graph
// loads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { serveDist } from '../scripts/serve-dist.mjs';

const SITE_ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const DIST = join(SITE_ROOT, 'dist');

/** Installed before the page loads: builds an ANIM and drops it. Each frame
 * n sets the top-left byte to `fill(n)`, held `reltime` jiffies; `operation`
 * replaces 5 to build a file the player must decline. */
const HELPERS = `
window.__dropAnim = (opts) => {
  const { frames = 30, reltime = 2, operation = 5, name = 'test.anim', white = false } = opts || {};
  const chunk = (id, payload) => {
    const out = new Uint8Array(8 + payload.length + (payload.length % 2));
    out.set(new TextEncoder().encode(id), 0);
    new DataView(out.buffer).setUint32(4, payload.length);
    out.set(payload, 8);
    return out;
  };
  const cat = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  };
  const form = (kind, children) => chunk('FORM', cat(new TextEncoder().encode(kind), children));
  const bmhd = new Uint8Array(20);
  const v = new DataView(bmhd.buffer);
  v.setUint16(0, 16); v.setUint16(2, 8); bmhd[8] = 1; bmhd[14] = 10; bmhd[15] = 11;
  v.setUint16(16, 16); v.setUint16(18, 8);
  const parts = [form('ILBM', cat(chunk('BMHD', bmhd), chunk('CMAP', new Uint8Array([0, 0, 0, 255, 255, 255])), chunk('BODY', new Uint8Array(16))))];
  for (let n = 1; n < frames; n += 1) {
    const anhd = new Uint8Array(40);
    anhd[0] = operation;
    new DataView(anhd.buffer).setUint32(14, reltime);
    const dlta = new Uint8Array(64 + 5);
    new DataView(dlta.buffer).setUint32(0, 64);
    dlta.set([1, 0, 1, white || n % 2 ? 0xff : 0x00, 0], 64);
    parts.push(form('ILBM', cat(chunk('ANHD', anhd), chunk('DLTA', dlta))));
  }
  window.__drop(form('ANIM', cat(...parts)), name);
};
window.__drop = (bytes, name) => {
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], name, { type: 'application/octet-stream' }));
  document.getElementById('drop-target').dispatchEvent(
    new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
  );
};
window.__setHidden = (hidden) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
};
`;

async function withPage(
  options: { reducedMotion?: 'reduce' | 'no-preference' },
  body: (page: Page, errors: string[]) => Promise<void>,
): Promise<void> {
  if (!existsSync(DIST)) throw new Error('animation.spec: no dist/ — run `npm run build` first.');
  const { server, baseUrl } = await serveDist(DIST);
  try {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ reducedMotion: options.reducedMotion ?? 'no-preference' });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.addInitScript(HELPERS);
      await page.goto(baseUrl, { waitUntil: 'load' });
      await page.waitForSelector('#drop-target');
      await body(page, errors);
      assert.deepEqual(errors, [], `page logged an error: ${errors.join('; ')}`);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const frameOf = async (page: Page) =>
  Number((await page.locator('#anim-position').textContent())?.match(/Frame (\d+)/)?.[1] ?? NaN);

test('an animation opens, plays, pauses, restarts and finishes', async () => {
  await withPage({}, async (page) => {
    await page.evaluate(() => (window as any).__dropAnim({ frames: 30, reltime: 2 }));
    const panel = page.locator('#player-panel');
    await panel.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await panel.locator('#player-format').textContent(), 'Amiga IFF ANIM animation');
    assert.match((await panel.locator('#player-dimensions').textContent()) ?? '', /16 × 8 mode pixels, 30 frames/);
    assert.equal(await page.locator('#player-canvas').evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`), '16x8');
    assert.equal(await page.locator('#player-override-wrap').isHidden(), true, 'no format override for an animation');

    // Plays on its own, and the counter moves.
    await page.locator('#anim-status').filter({ hasText: 'Playing' }).waitFor();
    await page.waitForFunction(() => /Frame ([3-9]|\d\d) of 30/.test(document.getElementById('anim-position')?.textContent ?? ''));

    // Pause holds the frame.
    await page.locator('#anim-play').click();
    await page.locator('#anim-status').filter({ hasText: 'Paused' }).waitFor();
    assert.equal(await page.locator('#anim-play').textContent(), 'Play');
    const paused = await frameOf(page);
    await page.waitForTimeout(300);
    assert.equal(await frameOf(page), paused);

    // Restart goes back to the first frame and stays paused.
    await page.locator('#anim-restart').click();
    assert.equal(await page.locator('#anim-position').textContent(), 'Frame 1 of 30');

    // Loop off: it plays to the end and says so.
    await page.locator('#anim-loop').uncheck();
    await page.locator('#anim-play').click();
    await page.locator('#anim-status').filter({ hasText: 'Finished' }).waitFor({ timeout: 10_000 });
    assert.equal(await page.locator('#anim-position').textContent(), 'Frame 30 of 30');

    // Play from the end starts over.
    await page.locator('#anim-play').click();
    await page.locator('#anim-status').filter({ hasText: 'Playing' }).waitFor();
  });
});

test('with looping on it comes round again', async () => {
  await withPage({}, async (page) => {
    await page.evaluate(() => (window as any).__dropAnim({ frames: 4, reltime: 2 }));
    await page.waitForFunction(() => document.getElementById('anim-position')?.textContent === 'Frame 4 of 4', undefined, { timeout: 10_000 });
    await page.waitForFunction(() => document.getElementById('anim-position')?.textContent === 'Frame 1 of 4', undefined, { timeout: 10_000 });
    assert.equal(await page.locator('#anim-status').textContent(), 'Playing');
  });
});

test('reduced motion opens it paused, and the keyboard starts it', async () => {
  await withPage({ reducedMotion: 'reduce' }, async (page) => {
    await page.evaluate(() => (window as any).__dropAnim({ frames: 30, reltime: 1 }));
    await page.locator('#anim-controls').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.locator('#anim-status').textContent(), 'Paused');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#anim-position').textContent(), 'Frame 1 of 30');

    await page.locator('#anim-play').focus();
    await page.keyboard.press('Space');
    await page.locator('#anim-status').filter({ hasText: 'Playing' }).waitFor();
    await page.keyboard.press('Enter');
    await page.locator('#anim-status').filter({ hasText: 'Paused' }).waitFor();
  });
});

test('a hidden tab stops the clock and a shown one starts it again', async () => {
  await withPage({}, async (page) => {
    await page.evaluate(() => (window as any).__dropAnim({ frames: 200, reltime: 1 }));
    await page.locator('#anim-status').filter({ hasText: 'Playing' }).waitFor({ timeout: 10_000 });
    await page.evaluate(() => (window as any).__setHidden(true));
    const hiddenAt = await frameOf(page);
    await page.waitForTimeout(400);
    assert.equal(await frameOf(page), hiddenAt, 'no frames advance while hidden');
    await page.evaluate(() => (window as any).__setHidden(false));
    await page.waitForFunction((at) => {
      const n = Number(document.getElementById('anim-position')?.textContent?.match(/Frame (\d+)/)?.[1]);
      return n > at;
    }, hiddenAt);
    // Hidden time is not played back: 400 ms at 60 fps would be ~24 frames.
    assert.ok((await frameOf(page)) - hiddenAt < 20, 'the hidden time was played back');
  });
});

test('a speed control is offered, and called out when the file sets none', async () => {
  await withPage({}, async (page) => {
    await page.evaluate(() => (window as any).__dropAnim({ frames: 10, reltime: 0 }));
    await page.locator('#anim-controls').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.locator('#anim-speed-note').isVisible(), true);
    assert.match((await page.locator('#anim-speed option:checked').textContent()) ?? '', /Not set by the file/);
    await page.locator('#anim-speed').selectOption('60');
    await page.locator('#anim-restart').click();
    await page.waitForTimeout(500);
    assert.equal(await frameOf(page), 1, 'one frame a second holds frame 1 for half a second');

    await page.evaluate(() => (window as any).__dropAnim({ frames: 10, reltime: 3, name: 'timed.anim' }));
    await page.locator('#player-source').filter({ hasText: 'timed.anim' }).waitFor();
    assert.equal(await page.locator('#anim-speed-note').isHidden(), true);
    assert.match((await page.locator('#anim-speed option:checked').textContent()) ?? '', /file’s own timing|file's own timing/);
  });
});

test('an unsupported animation is named, not a generic failure', async () => {
  await withPage({}, async (page) => {
    await page.evaluate(() => (window as any).__dropAnim({ frames: 3, operation: 74, name: 'other.anim' }));
    await page.locator('#drop-target-status').filter({ hasText: 'operation 74' }).waitFor({ timeout: 10_000 });
    const status = (await page.locator('#drop-target-status').textContent()) ?? '';
    assert.match(status, /^Couldn't play that animation: delta frame 1: operation 74 is not supported/);
    assert.equal(await page.locator('#player-panel').isHidden(), true);
  });
});

test('dropping something else stops the animation for good', async () => {
  await withPage({}, async (page) => {
    // Every frame after the first is white at the top left, so any stale
    // draw shows.
    await page.evaluate(() => (window as any).__dropAnim({ frames: 200, reltime: 1, white: true }));
    await page.locator('#anim-status').filter({ hasText: 'Playing' }).waitFor({ timeout: 10_000 });

    // A blank SCREEN$: 6912 zero bytes, black everywhere. A stale frame
    // callback would draw the animation's white top-left byte over it.
    await page.evaluate(() => (window as any).__drop(new Uint8Array(6912), 'blank.scr'));
    await page.locator('#player-source').filter({ hasText: 'blank.scr' }).waitFor({ timeout: 10_000 });
    assert.equal(await page.locator('#anim-controls').isHidden(), true);
    assert.equal(await page.locator('#player-canvas').evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`), '256x192');

    // Compared with a pixel the 16×8 animation can never reach, so the
    // reference is the still picture's own colour, not the region under test.
    for (let sample = 0; sample < 5; sample += 1) {
      await page.waitForTimeout(100);
      const { region, reference } = await page.locator('#player-canvas').evaluate((c: HTMLCanvasElement) => {
        const context = c.getContext('2d')!;
        return {
          region: Array.from(context.getImageData(0, 0, 16, 8).data),
          reference: Array.from(context.getImageData(100, 100, 1, 1).data),
        };
      });
      assert.ok(
        region.every((value, i) => value === reference[i % 4]),
        `a stale animation frame was drawn over the picture (reference ${reference})`,
      );
    }
  });
});

/** Drops a white-on-blue SCREEN$ whose first cell flashes. */
const dropFlashing = (page: Page) =>
  page.evaluate(() => {
    const bytes = new Uint8Array(6912).fill(0xf0, 0, 6144).fill(0b00001111, 6144);
    bytes[6144] |= 0x80;
    (window as any).__drop(bytes, 'flash.scr');
  });

/** The Spectrum's white without BRIGHT. */
const WHITE = '194,194,194,255';

const topLeft = (page: Page) =>
  page.locator('#player-canvas').evaluate((c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, 1, 1).data.join());

test('a flashing screen flashes until stopped, and a still picture offers nothing', async () => {
  await withPage({}, async (page) => {
    await dropFlashing(page);
    const button = page.locator('#motion-toggle');
    await button.filter({ hasText: 'Stop flashing' }).waitFor({ timeout: 10_000 });
    const seen = new Set<string>();
    for (let sample = 0; sample < 12; sample += 1) {
      seen.add(await topLeft(page));
      await page.waitForTimeout(100);
    }
    assert.equal(seen.size, 2);

    await button.click();
    assert.equal(await button.textContent(), 'Flash');
    assert.equal(await topLeft(page), WHITE);
    await page.waitForTimeout(500);
    assert.equal(await topLeft(page), WHITE);

    await page.evaluate(() => (window as any).__drop(new Uint8Array(6912), 'blank.scr'));
    await page.locator('#player-source').filter({ hasText: 'blank.scr' }).waitFor({ timeout: 10_000 });
    assert.equal(await page.locator('#motion-controls').isHidden(), true);
  });
});

test('reduced motion keeps a flashing screen still until asked', async () => {
  await withPage({ reducedMotion: 'reduce' }, async (page) => {
    await dropFlashing(page);
    await page.locator('#motion-toggle').filter({ hasText: /^Flash$/ }).waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    assert.equal(await topLeft(page), WHITE);
  });
});

test('an Amiga picture cycles its colours only when asked', async () => {
  await withPage({}, async (page) => {
    await page.evaluate(() => {
      // 16×1 in two colours, which change places 60 times a second.
      const text = (id: string) => Array.from(id, (c) => c.charCodeAt(0));
      const chunk = (id: string, data: number[]) => [...text(id), 0, 0, 0, data.length, ...data];
      const body = [
        ...text('ILBM'),
        ...chunk('BMHD', [0, 16, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 0, 16, 0, 1]),
        ...chunk('CMAP', [255, 0, 0, 0, 0, 255]),
        ...chunk('CRNG', [0, 0, 0x40, 0, 0, 1, 0, 1]),
        ...chunk('BODY', [0xff, 0x00]),
      ];
      (window as any).__drop(new Uint8Array([...text('FORM'), 0, 0, 0, body.length, ...body]), 'cycle.iff');
    });
    const button = page.locator('#motion-toggle');
    await button.filter({ hasText: 'Cycle colours' }).waitFor({ timeout: 10_000 });
    const still = await topLeft(page);
    await page.waitForTimeout(200);
    assert.equal(await topLeft(page), still);
    assert.equal(await page.locator('#motion-note').isVisible(), true);

    await button.click();
    await page.waitForFunction(
      (before) => (document.getElementById('player-canvas') as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data.join() !== before,
      still,
    );
    await button.click();
    assert.equal(await topLeft(page), still);
  });
});

test('an Atari ST picture draws and cycles its colours', async () => {
  await withPage({}, async (page) => {
    await page.evaluate(() => {
      // Black and white change places 60 times a second. The first pixel is white.
      const neo = new Uint8Array(32_128);
      neo.set([0x07, 0x77], 6);
      neo.set([0x80, 0x01, 0x80, 0x01], 48);
      neo[128] = 0x80;
      (window as any).__drop(neo, 'CYCLE.NEO');
    });
    const button = page.locator('#motion-toggle');
    await button.filter({ hasText: 'Cycle colours' }).waitFor({ timeout: 10_000 });
    const white = '255,255,255,255';
    assert.equal(await topLeft(page), white);
    await button.click();
    await page.waitForFunction(
      (before) => (document.getElementById('player-canvas') as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data.join() !== before,
      white,
    );
  });
});

test('the transport buttons are big enough to tap', async () => {
  await withPage({}, async (page) => {
    await page.evaluate(() => (window as any).__dropAnim({ frames: 5, reltime: 2 }));
    await page.locator('#anim-controls').waitFor({ state: 'visible', timeout: 10_000 });
    for (const id of ['#anim-play', '#anim-restart']) {
      const box = await page.locator(id).boundingBox();
      assert.ok(box && box.width >= 24 && box.height >= 24, `${id} is ${box?.width}x${box?.height}, under 24 px`);
    }
  });
});
