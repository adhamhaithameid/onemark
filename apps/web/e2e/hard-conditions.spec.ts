/**
 * The app when things go wrong: no network, a slow one, a full disk, a slow
 * CPU, big notes, odd files, two windows. Each case failed or was unknown
 * before 2026-12-23.
 */
import { expect } from '@playwright/test';

import { edit, mod, open, seed, start, stored, test } from './helpers.js';

const PROSE = 'Some **bold** text with `code` and a [link](x.md). #tag\n\n';

test.describe('network', () => {
  test('works without a network after the first visit', async ({ page, context, browserName }) => {
    test.skip(browserName === 'webkit', 'Playwright cannot take WebKit offline with a service worker');
    await start(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect(page.locator('.om-row').first()).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await open(page, 'Welcome');
    await edit(page); // loads code that this visit did not load before
    await expect(page.locator('.ol-h1')).toBeVisible();
    await page.keyboard.type('offline');
    await expect.poll(() => stored(page, 'Welcome.md')).toContain('offline');
  });

  test('shows something within 3 seconds on a slow phone network', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'only Chromium can slow the network');
    const devtools = await context.newCDPSession(page);
    await devtools.send('Network.enable');
    await devtools.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 400,
      downloadThroughput: 50_000,
      uploadThroughput: 50_000,
    });
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.getByText('Opening your notes')).toBeVisible({ timeout: 3_000 });
  });
});

test.describe('storage', () => {
  test('a full disk keeps the text, says so, and saves when there is space', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'only Chromium can set the storage quota');
    await start(page);
    await open(page, 'Welcome');
    await edit(page);
    const devtools = await context.newCDPSession(page);
    const origin = new URL(page.url()).origin;
    const before = await stored(page, 'Welcome.md');
    await devtools.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 });
    await page.keyboard.type('no space ');
    await expect(page.locator('.om-save-state')).toHaveText('Not saved');
    expect(await stored(page, 'Welcome.md')).toBe(before);
    await devtools.send('Storage.overrideQuotaForOrigin', { origin });
    await expect.poll(() => stored(page, 'Welcome.md'), { timeout: 15_000 }).toContain('no space');
    await expect(page.locator('.om-save-state')).toHaveText('Saved');
  });

  test('two windows never drop the text of each other', async ({ page, context }) => {
    await start(page);
    const other = await context.newPage();
    await other.goto('/');
    await expect(other.locator('.om-row').first()).toBeVisible();
    // The first window must not lose what the second one opens over.
    for (const [window, text] of [[page, 'FIRST'], [other, 'SECOND']] as const) {
      await open(window, 'Welcome');
      await edit(window);
      await window.keyboard.type(text);
      await expect.poll(() => stored(page, 'Welcome.md')).toContain(text);
    }
    expect(await stored(page, 'Welcome.md')).toContain('FIRST');
  });

  test('a browser without storage still works, and warns', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'storage', { value: undefined });
    });
    await page.goto('/');
    await expect(page.locator('.om-notice')).toContainText('lost when you close');
    await page.getByRole('button', { name: 'New note' }).first().click();
    await expect(page.locator('.cm-content')).toBeVisible();
  });
});

test.describe('odd files', () => {
  test('one letter in a Windows file changes one line only', async ({ page }) => {
    await start(page);
    await seed(page, { 'win.md': '\ufeff# Win\r\n\r\nline\r\n' });
    await open(page, 'Win');
    await edit(page);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
    await page.keyboard.type('Z');
    await expect.poll(() => stored(page, 'win.md')).toBe('\ufeff# Win\r\n\r\nline\r\nZ');
  });

  test('a file that is not text stays whole and says why it does not open', async ({ page }) => {
    await start(page);
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const file = await (await root.getFileHandle('latin.md', { create: true })).createWritable();
      await file.write(new Uint8Array([0x23, 0x20, 0xe9, 0xff, 0x0a]));
      await file.close();
    });
    await page.reload();
    await open(page, 'latin');
    await expect(page.getByRole('alert').filter({ hasText: 'not a text file' })).toBeVisible();
  });

  test('odd names are listed and open', async ({ page }) => {
    await start(page);
    await seed(page, { '😀 ملف.md': '# Emoji', 'a%20b#c.md': '# Percent', 'UPPER.MD': '# Upper', 'long.markdown': '# Long' });
    for (const title of ['Emoji', 'Percent', 'Upper', 'Long']) {
      await open(page, title);
      await expect(page.locator('.markdown-body h1')).toHaveText(title);
    }
  });
});

test.describe('size', () => {
  const cases: Record<string, string> = {
    '1 MB of prose': PROSE.repeat(18_000),
    '5 MB of prose': PROSE.repeat(90_000),
    'one line of 1 MB': 'word '.repeat(200_000),
    '10,000 nested quotes': `${'>'.repeat(10_000)} x`,
    '10,000 open brackets': '['.repeat(10_000),
    'a table of 5,000 rows': `|a|b|\n|-|-|\n${'|1|2|\n'.repeat(5_000)}`,
    '5,000 tasks': '- [ ] x\n'.repeat(5_000),
  };
  for (const [name, body] of Object.entries(cases)) {
    test(`${name}: opens in 3 seconds and takes text`, async ({ page }) => {
      await start(page);
      await seed(page, { 'big.md': `# Big note\n\n${body}` });
      const from = Date.now();
      await open(page, 'Big note');
      await expect(page.locator('.markdown-body h1')).toHaveText('Big note');
      expect(Date.now() - from).toBeLessThan(3_000);
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await page.locator('.cm-content').click({ position: { x: 80, y: 40 } });
      await page.keyboard.type('hey');
      await expect(page.locator('.om-save-state')).toHaveText('Saved', { timeout: 20_000 });
      // Only what is on screen is drawn, in both views.
      expect(await page.locator('.cm-line').count()).toBeLessThan(500);
    });
  }

  test('typing stays usable on a CPU that is 6 times slower', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'only Chromium can slow the CPU');
    await start(page);
    await seed(page, { 'big.md': `# Big note\n\n${PROSE.repeat(2_000)}` });
    await open(page, 'Big note');
    await edit(page);
    await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const from = Date.now();
    for (let i = 0; i < 40; i++) await page.keyboard.press('a');
    expect((Date.now() - from) / 40).toBeLessThan(100);
  });
});

test('fast clicks end on the note that was clicked last', async ({ page }) => {
  await start(page);
  await seed(page, { 'a.md': '# Alpha', 'b.md': '# Beta' });
  for (let i = 0; i < 30; i++) await page.locator(`.om-row[data-path="${i % 2 ? 'a' : 'b'}.md"]`).click();
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.locator('.om-place')).toHaveText('a.md');
  await expect(page.locator('.markdown-body h1')).toHaveText('Alpha');
  expect(await stored(page, 'b.md')).toBe('# Beta');
});

test('menus and dialogs survive interruption', async ({ page }) => {
  await start(page);
  await open(page, 'Welcome');
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'More actions' }).click({ delay: 0 });
  await page.keyboard.press('Escape');
  for (let i = 0; i < 6; i++) await page.keyboard.press(`${mod}+p`);
  await expect(page.locator('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog, .om-menu')).toHaveCount(0);
});
