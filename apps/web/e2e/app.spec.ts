/**
 * The built app in a real browser, with real browser storage. Each flow ends
 * with what the user would check: the page, or the file.
 */
import { expect, test, type Page } from '@playwright/test';

/** Reads a file of the library straight from browser storage. */
const stored = (page: Page, path: string): Promise<string | null> =>
  page.evaluate(async (target) => {
    try {
      const parts = target.split('/');
      let folder = await navigator.storage.getDirectory();
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
      return await (await (await folder.getFileHandle(parts.at(-1)!)).getFile()).text();
    } catch {
      return null;
    }
  }, path);

/** Puts files into browser storage and reloads. */
async function seed(page: Page, files: Record<string, string>): Promise<void> {
  await page.evaluate(async (entries) => {
    for (const [path, text] of Object.entries(entries)) {
      const parts = path.split('/');
      let folder = await navigator.storage.getDirectory();
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
      const file = await (await folder.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await file.write(text);
      await file.close();
    }
  }, files);
  await page.reload();
  await expect(page.locator('.om-row').first()).toBeVisible();
}
const open = (page: Page, title: string) => page.locator('.om-row', { hasText: title }).click();
const paste = (page: Page, text: string) =>
  page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('.om-row', { hasText: 'Welcome to OneMark' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a new note is written, saved and still there after a reload', async ({ page }) => {
  await page.getByRole('button', { name: 'New note' }).first().click();
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.type('First note\n\nSome **bold** text.');
  await expect.poll(() => stored(page, 'Untitled.md')).toBe('# First note\n\nSome **bold** text.');
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.locator('.markdown-body h1')).toHaveText('First note');
  await expect(page.locator('.markdown-body strong')).toHaveText('bold');
  await expect.poll(() => stored(page, 'First note.md')).toContain('bold');
  await page.reload();
  await expect(page.locator('.markdown-body h1')).toHaveText('First note');
});

test('a note in a folder saves to its own file', async ({ page }) => {
  await seed(page, { 'README.md': '# Root', 'docs/README.md': '# Nested' });
  await open(page, 'Nested');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type('changed');
  await expect.poll(() => stored(page, 'docs/README.md')).toBe('changed');
  expect(await stored(page, 'README.md')).toBe('# Root');
});

test('code has colours and math shows once', async ({ page }) => {
  await paste(page, '# Paste\n\n```rust\nfn main() { let x = 1; }\n```\n\nEuler $e^{i\\pi}$ end\n');
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  const body = page.locator('.markdown-body');
  const colours = () =>
    body.locator('pre span').evaluateAll((all) => new Set(all.map((s) => getComputedStyle(s).color)).size);
  await expect.poll(colours).toBeGreaterThan(2);
  await expect(body.locator('math')).toHaveCount(1);
  expect((await body.locator('p').last().innerText()).match(/π/g)).toHaveLength(1);
});

test('links, tags and search find notes', async ({ page }) => {
  await seed(page, { 'a.md': '# Alpha\n\nSee [[Beta]] #topic/one', 'b.md': '# Beta\n\nzebra' });
  await open(page, 'Alpha');
  await page.locator('.markdown-body .om-wikilink').click();
  await expect(page.locator('.markdown-body h1')).toHaveText('Beta');
  await page.locator('.om-nav-row', { hasText: 'topic' }).first().click();
  await expect(page.locator('.om-row')).toHaveCount(1);
  await page.locator('.om-nav-row', { hasText: 'All notes' }).click();
  await page.getByLabel('Search notes').fill('zebra');
  await expect(page.locator('.om-row')).toHaveCount(1);
  await expect(page.locator('.om-row')).toContainText('Beta');
});

test('[[ completes to a note', async ({ page }) => {
  await seed(page, { 'b.md': '# Beta note' });
  await page.getByRole('button', { name: 'New note' }).first().click();
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.type('T\n\n[[bet');
  await expect(page.locator('.cm-tooltip-autocomplete li')).toHaveCount(1);
  await page.waitForTimeout(100); // CodeMirror ignores Enter for the first 75 ms
  await page.keyboard.press('Enter');
  await expect(page.locator('.cm-content')).toContainText('[[Beta note]]');
});

test('the theme follows the system and can be forced', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press(`${mod}+,`);
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('a phone shows one column at a time and never scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.om-note')).toBeHidden();
  await open(page, 'Welcome');
  await expect(page.locator('.om-list')).toBeHidden();
  await expect(page.locator('.markdown-body h1')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Back to notes' }).click();
  await expect(page.locator('.om-row').first()).toBeVisible();
  await page.getByRole('button', { name: 'Show folders and tags' }).click();
  await expect(page.locator('.om-nav')).toBeInViewport();
});

test('a script in a note never runs', async ({ page }) => {
  await paste(page, '# X\n\n<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>\n\n[[<img src=x onerror=window.hacked=1>]]\n');
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.locator('.markdown-body h1')).toHaveText('X');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
});
