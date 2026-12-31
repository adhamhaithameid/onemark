/** WCAG 2.2 A and AA on every screen, in both themes, plus the keyboard alone. */
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

import { isMac, mod, open, seed, start, stored, test } from './helpers.js';
import { PALETTES } from '../src/shell/settings';

async function check(page: Page): Promise<void> {
  // A running animation makes a colour that no user reads.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')}`)).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every screen passes WCAG 2.2 AA (${colorScheme})`, async ({ page, isMobile }) => {
    await page.emulateMedia({ colorScheme });
    await start(page);
    await check(page);
    await open(page, 'Welcome');
    await check(page);
    if (!isMobile) {
      await page.keyboard.press(`${mod}+f`);
      await page.getByRole('searchbox', { name: 'Find in this note' }).fill('note');
      await check(page);
      await page.keyboard.press('Escape');
    }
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

  test(`each set of colours passes WCAG 2.2 AA (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await start(page);
    await seed(page, { 'All.md': 'A [link](https://x.example), `code`, [[Gone]] #tag\n\n> quote\n\n| a |\n|---|\n| b |\n| c |\n\n- [ ] do\n\nPress <kbd>K</kbd>\n\n```\ncode\n```' });
    await open(page, 'All');
    test.slow(); // two checks for each palette
    for (const palette of Object.keys(PALETTES).filter((name) => name !== 'github')) {
      await page.keyboard.press(`${mod}+,`);
      await page.getByLabel('Colours').selectOption(palette);
      await check(page);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog')).toHaveCount(0);
      await check(page);
    }
  });

  test(`each look and the quick notes pass WCAG 2.2 AA (${colorScheme})`, async ({ page }) => {
    test.slow();
    await page.emulateMedia({ colorScheme });
    await start(page);
    const quick = (color: string) => `---\ncolor: ${color}\n---\n\n## Title\n\nA [link](https://x.example), \`code\`\n\n> quote\n\n- [ ] do\n`;
    const colours = ['yellow', 'orange', 'pink', 'purple', 'blue', 'green', 'grey'];
    await seed(page, { 'All.md': 'A [link](https://x.example)\n\n- [ ] do', ...Object.fromEntries(colours.map((c) => [`Quick Notes/${c}.md`, quick(c)])) });
    for (const look of ['OneMark', 'Liquid Glass', 'Material 3']) {
      await page.keyboard.press(`${mod}+,`);
      await page.getByRole('button', { name: look, exact: true }).click();
      await check(page);
      await page.getByRole('button', { name: 'Manage themes' }).click();
      await check(page);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog')).toHaveCount(0);
      await check(page);
      await page.keyboard.press(`${mod}+Shift+j`);
      await expect(page.locator('.om-quick-card a[href^="https"]')).toHaveCount(7);
      await check(page);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog')).toHaveCount(0);
    }
  });

  test(`a canvas passes WCAG 2.2 AA (${colorScheme})`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'the library is a drawer there');
    await page.emulateMedia({ colorScheme });
    await start(page);
    const card = (id: string, x: number, more: object) => ({ id, x, y: 0, width: 200, height: 120, ...more });
    const nodes = [
      card('a', 0, { type: 'text', text: '# Card\n\ntext', color: '3' }),
      card('b', 300, { type: 'link', url: 'https://x.example/a' }),
      card('c', 600, { type: 'file', file: 'gone.md' }),
      card('g', -40, { type: 'group', label: 'Group', width: 900, height: 200, y: -40, color: '6' }),
    ];
    await seed(page, { 'Board.canvas': JSON.stringify({ nodes, edges: [{ id: 'e', fromNode: 'a', toNode: 'b', label: 'to' }] }) });
    await page.locator('.om-nav-row', { hasText: 'Board' }).click();
    await expect(page.locator('.om-card h1')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('toolbar', { name: 'Chosen cards' })).toBeVisible();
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
  await page.keyboard.press(isMac ? 'Meta+ArrowDown' : 'Control+End');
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
