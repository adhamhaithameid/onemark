/** Changing the view keeps the place: the text that the user looks at, and the cursor. */
import { expect, type Page } from '@playwright/test';

import { mod, open, seed, start, test } from './helpers';

const LONG = `# Trip plan\n\n${Array.from(
  { length: 60 },
  (_, i) => `## Day ${i + 1}\n\nThe text of day ${i + 1} with a [link](https://example.com/${i}) and **bold** words. #trip\n\n- [ ] Pack ${i + 1}\n- [x] Book ${i + 1}\n\n| A | B |\n| - | - |\n| ${i + 1} | two |\n`,
).join('\n')}`;

const view = (page: Page, name: string): Promise<void> => page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true }).click();
/** The height of a heading in one of the panes, when it is on the screen. */
const heightOf = (page: Page, pane: string, day: number): Promise<number | null> =>
  page.evaluate(
    ([selector, name]) => {
      const box = document.querySelector(selector as string)?.getBoundingClientRect();
      const all = [...document.querySelectorAll(`${selector} h2, ${selector} .cm-line`)];
      const y = all.find((line) => line.textContent?.replace('## ', '') === name)?.getBoundingClientRect();
      return box && y && y.height > 0 && y.top >= box.top - 40 && y.top < box.bottom ? Math.round(y.top) : null;
    },
    [pane, `Day ${day}`] as const,
  );
const READ = '.onemark-preview-pane';
const TEXT = '.cm-scroller';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await start(page);
  await seed(page, { 'Trip plan.md': LONG });
  await open(page, 'Trip plan');
  await expect(page.locator(`${READ} h2`)).toHaveCount(60);
});

test('Edit starts at the text that is on the screen', async ({ page }) => {
  await page.locator(`${READ} h2`).nth(29).evaluate((heading) => heading.scrollIntoView({ block: 'start' }));
  await view(page, 'Edit');
  await expect.poll(() => heightOf(page, TEXT, 30)).not.toBeNull();
  // The typing goes there too, and the page does not jump away.
  await page.keyboard.type('hello');
  await expect(page.locator('.cm-line', { hasText: 'hello' })).toBeInViewport();
  await expect.poll(() => heightOf(page, TEXT, 30)).not.toBeNull();
});

test('the cursor stays at its height through all views, and Live draws the page there', async ({ page }) => {
  await view(page, 'Edit');
  await page.keyboard.press(`${mod}+${process.platform === 'darwin' ? 'ArrowDown' : 'End'}`);
  await page.keyboard.type('\n\nThe last words');
  const words = page.locator('.cm-line', { hasText: 'The last words' });
  await expect(words).toBeInViewport();
  for (const name of ['Side by side', 'Edit', 'Read', 'Side by side', 'Read', 'Edit']) {
    await view(page, name);
    const seen = name === 'Read' ? page.locator(`${READ} p`, { hasText: 'The last words' }) : words;
    await expect(seen, name).toBeInViewport();
    await page.waitForTimeout(400); // what loads late must not move it away
    await expect(seen, name).toBeInViewport();
  }
  await expect(page.locator('.cm-line.ol-h2', { hasText: 'Day 60' })).toBeInViewport();
  await expect(page.locator('.cm-line', { hasText: '## Day' })).toHaveCount(0);
  await page.keyboard.type(', and more');
  await expect(page.locator('.cm-line', { hasText: 'The last words, and more' })).toBeInViewport();
});

test('side by side, both columns show the same part', async ({ page }) => {
  await view(page, 'Side by side');
  await page.locator('.cm-scroller').evaluate((scroller) => (scroller.scrollTop = scroller.scrollHeight / 2));
  await expect
    .poll(async () => {
      for (let day = 1; day <= 60; day++) {
        const [text, read] = [await heightOf(page, TEXT, day), await heightOf(page, READ, day)];
        if (text !== null && read !== null) return Math.abs(text - read) < 60;
      }
      return false;
    })
    .toBe(true);
});
