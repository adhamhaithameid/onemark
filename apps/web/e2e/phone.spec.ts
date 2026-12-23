/** The app under a finger, on the screens of an iPhone and of an Android phone. */
import { expect } from '@playwright/test';

import { open, seed, start, stored, test } from './helpers.js';

test.skip(({ isMobile }) => !isMobile, 'phones only');

test('list, note, edit and back', async ({ page }) => {
  await start(page);
  await seed(page, { 'a.md': '# Alpha\n\ntext' });
  await open(page, 'Alpha');
  await expect(page.locator('.om-list')).toBeHidden();
  await page.getByRole('button', { name: 'Edit', exact: true }).tap();
  await page.locator('.cm-content').tap();
  await page.keyboard.type('Z');
  await expect.poll(() => stored(page, 'a.md')).toContain('Z');
  // The toolbar is above the keyboard, so it is at the bottom of the editor.
  const bar = (await page.locator('.onemark-formatting-bar').boundingBox())!;
  const text = (await page.locator('.cm-content').boundingBox())!;
  expect(bar.y).toBeGreaterThan(text.y);
  await page.getByRole('button', { name: 'Back to notes' }).tap();
  await expect(page.locator('.om-row').first()).toBeVisible();
});

test('every control is big enough for a finger', async ({ page }) => {
  await start(page);
  await open(page, 'Welcome');
  await expect(page.locator('.om-list')).toBeHidden(); // its buttons have no size now
  const small = await page.locator('button:visible').evaluateAll((all) =>
    all
      .map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 40 || box.height < 40)
      .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`),
  );
  expect(small).toEqual([]);
});

test('no page is wider than the screen, and fields do not zoom', async ({ page }) => {
  await start(page);
  await seed(page, { 'w.md': `# Wide\n\n${'x'.repeat(400)}\n\n| ${'cell | '.repeat(20)}\n|${'-|'.repeat(20)}` });
  await open(page, 'Wide');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const size = await page.locator('.om-search-input').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(size).toBeGreaterThanOrEqual(16);
});
