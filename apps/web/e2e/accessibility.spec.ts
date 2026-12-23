/** WCAG 2.2 A and AA on every screen, in both themes, plus the keyboard alone. */
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

import { mod, open, seed, start, stored, test } from './helpers.js';

async function check(page: Page): Promise<void> {
  // A running animation makes a colour that no user reads.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')}`)).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every screen passes WCAG 2.2 AA (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await start(page);
    await check(page);
    await open(page, 'Welcome');
    await check(page);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.locator('.ol-h1')).toBeVisible();
    await check(page);
    await page.getByRole('button', { name: 'More actions' }).click();
    await check(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press(`${mod}+,`);
    await check(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press(`${mod}+p`);
    await check(page);
  });
}

test('a whole task works with the keyboard alone', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones have no keyboard shortcuts');
  await start(page);
  await seed(page, { 'a.md': '# Alpha', 'b.md': '# Beta' });
  await page.keyboard.press(`${mod}+p`);
  await page.keyboard.type('alp');
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('.markdown-body h1')).toHaveText('Alpha');
  await page.keyboard.press(`${mod}+Shift+e`);
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.type(' typed');
  await expect.poll(() => stored(page, 'a.md')).toBe('# Alpha typed');
});

test('text at 200% size and reduced motion still fit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 640, height: 512 }); // 1280 px at 200% zoom
  await start(page);
  await open(page, 'Welcome');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeInViewport();
});
