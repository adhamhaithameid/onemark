/** Quick notes, themes, word suggestions, voice and links, in a real browser. */
import { expect } from '@playwright/test';

import { edit, mod, open, seed, start, stored, test } from './helpers';

test('writes a quick note, changes its colour, deletes it and takes it back', async ({ page }) => {
  await start(page);
  await page.keyboard.press(`${mod}+Shift+j`);
  await expect(page.getByLabel('New quick note').locator('textarea')).toBeFocused();
  await page.keyboard.type('Buy milk');
  await page.locator('.om-quick-pick').nth(4).click();
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect.poll(() => stored(page, 'Quick Notes/Buy milk.md')).toBe('---\ncolor: blue\n---\n\nBuy milk\n');

  // The menu must work above the dialog, and close alone.
  await page.getByRole('button', { name: 'Colour: Blue' }).click();
  await page.getByRole('menuitemradio', { name: 'Pink' }).click();
  await expect.poll(() => stored(page, 'Quick Notes/Buy milk.md')).toContain('color: pink');

  await page.locator('.om-quick-text').click();
  await page.keyboard.type(' and bread');
  await page.keyboard.press('Escape');
  await expect.poll(() => stored(page, 'Quick Notes/Buy milk.md')).toContain('Buy milk and bread');
  await expect(page.locator('.om-quick')).toBeVisible();

  await page.getByRole('button', { name: 'More for Buy milk' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.locator('.om-quick-card')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => stored(page, 'Quick Notes/Buy milk.md')).toContain('and bread');
});

test('a link of a web page fills the field and saves nothing', async ({ page }) => {
  await start(page);
  await page.goto('/?do=quick-note&text=From%20a%20page&color=green');
  await expect(page.getByLabel('New quick note').locator('textarea')).toHaveValue('From a page');
  expect(new URL(page.url()).search).toBe('');
  expect(await stored(page, 'Quick Notes/From a page.md')).toBeNull();
});

test('suggests a word that the notes know, and Tab takes it', async ({ page }) => {
  await start(page);
  await seed(page, { 'A.md': 'Zanzibar trip. Zanzibar hotel. Zanzibar food.', 'Other.md': 'Go' });
  await open(page, 'Other');
  await edit(page);
  await page.keyboard.press(mod === 'Meta' ? 'Meta+ArrowDown' : 'Control+End');
  await page.waitForTimeout(500); // it learns after the start
  await page.keyboard.type(' to zanz');
  await expect(page.locator('.om-ghost')).toHaveText('ibar');
  await page.keyboard.press('Tab');
  await page.keyboard.type(' now');
  await expect.poll(() => stored(page, 'Other.md')).toBe('Go to zanzibar now');
});

test('a theme file changes the colours, and a file with CSS is refused', async ({ page }) => {
  await start(page);
  await page.keyboard.press(`${mod}+,`);
  await page.getByRole('button', { name: 'Manage themes' }).click();
  const input = page.getByLabel('Theme file');
  const file = (text: string) => ({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await input.setInputFiles(file('{"name":"Bad","light":{"background":"url(https://x.example)","text":"#000","accent":"#00f"}}'));
  await expect(page.locator('.om-toast')).toContainText('The theme was not added');
  await input.setInputFiles(file('{"name":"Sea","light":{"background":"#e0f0ff","text":"#002244","accent":"#0066cc"}}'));
  await expect(page.locator('.om-theme-name').first()).toHaveText('Sea');
  const colour = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await expect.poll(colour).toBe('rgb(224, 240, 255)');
  await page.reload();
  await expect.poll(colour).toBe('rgb(224, 240, 255)');
});

test('voice typing asks first, then writes what it hears', async ({ page }) => {
  await page.addInitScript(() => {
    class Recogniser {
      onresult?: (event: unknown) => void;
      onend?: () => void;
      start(): void {
        const result = Object.assign([{ transcript: 'hello from my voice' }], { isFinal: true });
        setTimeout(() => this.onresult?.({ resultIndex: 0, results: [result] }), 50);
      }
      stop(): void {
        this.onend?.();
      }
    }
    Object.assign(window, { SpeechRecognition: Recogniser, webkitSpeechRecognition: Recogniser });
  });
  await start(page);
  await seed(page, { 'Speech.md': 'Start.' });
  await open(page, 'Speech');
  await edit(page);
  await page.keyboard.press(mod === 'Meta' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press(`${mod}+Shift+m`);
  await page.getByRole('button', { name: 'Use voice typing' }).click();
  await expect.poll(() => stored(page, 'Speech.md')).toBe('Start. Hello from my voice');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.om-voice')).toHaveCount(0);
});

test('the edge of the library moves with the mouse and stays', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 800 });
  await start(page);
  const edge = page.getByRole('separator', { name: 'Width of the library' });
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + 4, 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 64, 300, { steps: 4 });
  await page.mouse.up();
  const width = () => page.locator('.om-nav').evaluate((nav) => Math.round(nav.getBoundingClientRect().width));
  await expect.poll(width).toBe(280);
  await page.reload();
  await expect.poll(width).toBe(280);
});
