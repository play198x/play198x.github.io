// The page as a visitor meets it: something ready to play, a shelf to pick
// from, and controls that change what is heard. Needs `npm run build` first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { serveDist } from '../scripts/serve-dist.mjs';

const DIST = join(new URL('..', import.meta.url).pathname, 'dist');

async function onPage(run: (page: Page) => Promise<void>): Promise<void> {
  const { server, baseUrl } = await serveDist(DIST);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await page.goto(baseUrl, { waitUntil: 'load' });
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const seconds = async (page: Page) => {
  const [minutes, rest] = ((await page.locator('#tune-time').textContent()) ?? '').split(' / ')[0].split(':');
  return Number(minutes) * 60 + Number(rest);
};

const moveSlider = (page: Page, ms: number) =>
  page.locator('#tune-slider').evaluate((slider: HTMLInputElement, value) => {
    slider.value = String(value);
    slider.dispatchEvent(new Event('input'));
    slider.dispatchEvent(new Event('change'));
  }, ms);

test('the page starts with a tune ready, and it can be moved through and muted', async () => {
  await onPage(async (page) => {
    await page.locator('#audio-title').filter({ hasText: "keeper's watch" }).waitFor();
    assert.equal(await page.locator('#audio-play-button').textContent(), 'Play', 'nothing plays unasked');
    assert.equal(await page.locator('.strip').count(), 4);

    // Moved before it has ever played: Play starts from there.
    await moveSlider(page, 30_000);
    assert.equal(await seconds(page), 30);
    await page.locator('#audio-play-button').click();
    await page.waitForFunction(() => /^0:3[1-9]/.test(document.getElementById('tune-time')?.textContent ?? ''));
    await page.waitForFunction(() => document.querySelector('.strip-note')?.textContent);
    // The lit sample and the channel's own label must name the same one.
    await page.waitForFunction(() => {
      const lit = [...document.querySelectorAll('.is-sounding')].map((it) => it.textContent?.trim());
      return lit.includes('the swell') && document.querySelector('.strip-sample')?.textContent === 'the swell';
    });

    await page.getByRole('button', { name: 'Solo channel 2' }).click();
    const pressed = await page.locator('[aria-label^="Mute"]').evaluateAll((all) => all.map((it) => it.getAttribute('aria-pressed')));
    assert.deepEqual(pressed, ['true', 'false', 'true', 'true']);
    await page.getByRole('button', { name: 'Solo channel 2' }).click();
    assert.equal(await page.locator('[aria-label^="Mute"][aria-pressed=true]').count(), 0);

    // Paused, the display still follows the slider.
    await page.locator('#audio-play-button').click();
    await moveSlider(page, 10_000);
    await page.waitForFunction(() => document.getElementById('tune-time')?.textContent?.startsWith('0:10'));
  });
});

test('everything on the shelf opens as what it says it is', async () => {
  await onPage(async (page) => {
    for (const [name, format] of [
      ['Fog Signal', /SID tune/],
      ['Lighthouse', /ANIM animation/],
      ['Moonrise', /SCREEN\$/],
      ['Sunset', /ILBM/],
      ['Keeper’s Watch', /ProTracker/],
    ] as const) {
      const button = page.locator('.shelf-button', { hasText: name });
      await button.click();
      await page.waitForFunction(
        (label) => document.querySelector('.shelf-button[aria-current]')?.textContent?.includes(label),
        name,
      );
      assert.equal(await page.locator('.panel:visible').count(), 1, name);
      assert.match(await page.locator('.panel:visible .facts').innerText(), format);
      assert.equal(await page.locator('#player-confidence-note').isVisible(), false, 'no doubt about our own files');
    }
  });
});

test('a chip tune shows its voices and has no slider or pattern', async () => {
  await onPage(async (page) => {
    await page.locator('.shelf-button', { hasText: 'Fog Signal' }).click();
    await page.locator('#audio-title').filter({ hasText: 'Fog Signal' }).waitFor();
    assert.equal(await page.locator('.strip').count(), 3);
    assert.equal(await page.locator('#tune-slider').isVisible(), false);
    assert.equal(await page.locator('#tune-pattern').isVisible(), false);
    await page.locator('#audio-play-button').click();
    await page.waitForFunction(() => document.querySelectorAll('.strip-note')[2]?.textContent);
  });
});

test('a file dropped while the first tune is loading is the one that stays', async () => {
  await onPage(async (page) => {
    await page.route('**/keepers-watch.mod', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await route.continue();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    const bytes = new Array(6912).fill(0);
    await page.waitForFunction(() => document.querySelector('.deck'));
    await page.locator('#file-picker').setInputFiles({ name: 'mine.scr', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
    await page.locator('#player-source').filter({ hasText: 'mine.scr' }).waitFor();
    await page.waitForTimeout(1_500);
    assert.equal(await page.locator('#player-panel').isVisible(), true);
    assert.equal(await page.locator('#audio-player-panel').isVisible(), false);
  });
});
