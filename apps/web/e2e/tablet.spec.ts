/** A tablet: columns, and fingers instead of a mouse. */
import { expect } from '@playwright/test';

import { open, seed, start, test } from './helpers';

test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true });

test('one finger hides and shows the columns, and leaves a wide table its scroll', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can send real touches from a test');
  await start(page);
  const cells = Array(30).fill('wide cell').join('|');
  await seed(page, { 'Wide.md': `# Garden\n\ntext\n\n|${cells}|\n|${Array(30).fill('-').join('|')}|\n|${cells}|\n` });
  await open(page, 'Garden');
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (x: number, y: number, dx: number): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 6, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const app = page.locator('.om-app');
  await expect(app).toHaveAttribute('data-columns', '3');
  await page.locator('.markdown-body h1').evaluate((heading) => (heading.dataset['mark'] = 'same'));
  await swipe(900, 600, -200);
  await expect(app).toHaveAttribute('data-columns', '2');
  await swipe(900, 600, -200);
  await expect(app).toHaveAttribute('data-columns', '1');
  await swipe(500, 600, 200);
  await expect(app).toHaveAttribute('data-columns', '2');
  // The note was not drawn again: its scroll and its marked text stay.
  await expect(page.locator('.markdown-body h1')).toHaveAttribute('data-mark', 'same');
  const table = (await page.locator('.markdown-body table').boundingBox())!;
  await swipe(900, table.y + 20, -200);
  await page.waitForTimeout(300);
  await expect(app).toHaveAttribute('data-columns', '2');
});
