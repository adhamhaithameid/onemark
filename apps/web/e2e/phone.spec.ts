/** The app under a finger, on the screens of an iPhone and of an Android phone. */
import AxeBuilder from '@axe-core/playwright';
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

test('a finger holds a bullet and moves the item; a quick one scrolls', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can send real touches from a test');
  await start(page);
  await seed(page, { 'l.md': '- one\n- two\n- three\n\nend\n' });
  await page.locator('.om-row[data-path="l.md"]').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).tap();
  await page.locator('.cm-line', { hasText: 'end' }).tap();
  const cdp = await page.context().newCDPSession(page);
  const drag = async (hold: number): Promise<void> => {
    const box = (await page.locator('.cm-line', { hasText: 'one' }).locator('.ol-bullet').boundingBox())!;
    const last = (await page.locator('.cm-line', { hasText: 'three' }).boundingBox())!;
    const [x, y, end] = [box.x + box.width / 2, box.y + box.height / 2, last.y + last.height - 3];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
    await page.waitForTimeout(hold);
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + ((end - y) * i) / 8, id: 0 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await drag(0);
  await expect(page.locator('.om-drop-line')).toHaveCount(0);
  await expect(page.locator('.cm-content')).toContainText(/one.*two.*three/s);
  await drag(500);
  await expect.poll(() => stored(page, 'l.md')).toBe('- two\n- three\n- one\n\nend\n');
});

test('fingers: a swipe on a row, and two fingers go back', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can send real touches from a test');
  await start(page);
  await seed(page, { 'a.md': '# Alpha\n\ntext', 'b.md': '# Beta\n\ntext' });
  const cdp = await page.context().newCDPSession(page);
  const drag = async (from: Array<[number, number]>, dx: number, dy: number): Promise<void> => {
    const at = (part: number) => from.map(([x, y], id) => ({ x: x + dx * part, y: y + dy * part, id }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
    for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / 8) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const row = page.locator('.om-row[data-path="a.md"]');
  const box = (await row.boundingBox())!;
  const middle = box.y + box.height / 2;
  await drag([[250, middle]], -160, 0);
  await expect(row).toBeVisible(); // the swipe did not open the note
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
  // axe does not look at icons.
  const colours = await page.locator('.om-row-actions .om-icon').evaluateAll((all) => all.map((node) => getComputedStyle(node).stroke));
  expect(new Set(colours).size).toBe(1);
  const contrast = await new AxeBuilder({ page }).include('.om-row-actions').withRules(['color-contrast']).analyze();
  expect(contrast.violations).toEqual([]);
  expect(contrast.passes).toHaveLength(1);
  await row.tap(); // closes it
  await expect(page.getByRole('button', { name: 'Pin', exact: true })).toBeHidden();
  // At once: Chromium on Android ignored a tap within a second of the swipe.
  await drag([[250, middle]], -160, 0);
  await page.getByRole('button', { name: 'Pin', exact: true }).tap();
  await expect(page.locator('.om-row').first()).toHaveAttribute('data-path', 'a.md');
  await expect(row).toHaveAttribute('aria-description', 'Pinned');

  await page.locator('.om-row[data-path="a.md"]').tap();
  await expect(page.locator('.markdown-body h1')).toHaveText('Alpha');
  await page.getByRole('button', { name: 'Back to notes' }).tap();
  await page.locator('.om-row[data-path="b.md"]').tap();
  await expect(page.locator('.markdown-body h1')).toHaveText('Beta');
  await drag([[120, 400], [180, 450]], 150, 0);
  await expect(page.locator('.markdown-body h1')).toHaveText('Alpha');
  await drag([[250, 400], [310, 450]], -150, 0);
  await expect(page.locator('.markdown-body h1')).toHaveText('Beta');
  // From the right edge: the panel with contents and links.
  const width = page.viewportSize()!.width;
  await drag([[width - 5, 400]], -150, 0);
  await expect(page.getByRole('complementary', { name: 'About this note' })).toBeVisible();
});

test('a finger pulls the note down and gets the search', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can send real touches from a test');
  await start(page);
  await seed(page, { 'a.md': '# Alpha\n\ntext' });
  await page.locator('.om-row[data-path="a.md"]').tap();
  await expect(page.locator('.markdown-body h1')).toHaveText('Alpha');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 300 }] });
  for (let y = 320; y <= 440; y += 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.getByRole('searchbox', { name: 'Find in this note' }).fill('alpha');
  await expect(page.locator('.om-find-state')).toHaveText('1 of 1');
});
