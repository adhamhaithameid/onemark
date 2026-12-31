/**
 * The built app in a real browser, with real browser storage. Each flow ends
 * with what the user would check: the page, or the file.
 */
import AxeBuilder from '@axe-core/playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { edit, isMac, mod, open, paste, seed, start, stored, test } from './helpers.js';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await start(page);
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
  await expect(page.locator('.cm-content')).toBeVisible(); // a pasted note opens in the editor
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  const body = page.locator('.markdown-body');
  const colours = () =>
    body.locator('pre span').evaluateAll((all) => new Set(all.map((s) => getComputedStyle(s).color)).size);
  await expect.poll(colours).toBeGreaterThan(2);
  await expect(body.locator('math')).toHaveCount(1);
  // On screen the letter is the italic one of mathematics, or the plain one.
  await expect(body.locator('math')).toBeVisible();
  expect((await body.locator('p').last().innerText()).match(/π|𝜋/gu)).toHaveLength(1);
});

test('links, tags and search find notes', async ({ page }) => {
  await seed(page, { 'a.md': '# Alpha\n\nSee [[Beta]] #topic/one', 'b.md': '# Beta\n\nzebra' });
  await open(page, 'Alpha');
  await page.locator('.markdown-body .om-wikilink').click();
  await expect(page.locator('.markdown-body h1')).toHaveText('Beta');
  await page.locator('.om-nav-row', { hasText: 'topic' }).first().click();
  await expect(page.locator('.om-row')).toHaveCount(1);
  await page.locator('.om-nav-row', { hasText: 'All notes' }).click();
  await expect(page.locator('.om-row')).toHaveCount(3);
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

test('a picture follows the theme of the app and its pixels never change', async ({ page }) => {
  const [light, dark] = ['https://x.example/light.png', 'https://x.example/dark.png'];
  await page.route('https://x.example/*', (route) => route.fulfill({ path: 'public/icon-192.png' }));
  await seed(page, {
    'Logo.md': `# Logo\n\n<picture><source media="(prefers-color-scheme: dark)" srcset="${dark}"><img alt="Logo" src="${light}"></picture>\n`,
  });
  await open(page, 'Logo');
  const image = page.locator('.markdown-body img[alt="Logo"]');
  const shown = (): Promise<string> => image.evaluate((node) => (node as HTMLImageElement).currentSrc);

  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(shown).toBe(light);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(shown).toBe(dark);
  for (let node = image; (await node.count()) > 0; node = node.locator('xpath=..')) {
    await expect(node).toHaveCSS('filter', 'none');
  }
});

test('the graph shows the library, and the pointer and the keyboard open a note', async ({ page }) => {
  await seed(page, { 'Home.md': '# Home\n\n[[Plan]]\n', 'Plan.md': '# Plan\n\n[[Home]] [[Later]]\n' });
  await page.locator('.om-row[data-path="Home.md"]').click();
  await page.keyboard.press(`${mod}+Shift+g`);
  const canvas = page.getByRole('img', { name: /^Graph of/ });
  await expect(canvas).toBeFocused();
  // The picture is not empty: some pixel has a colour.
  await expect
    .poll(() =>
      canvas.evaluate((node) => {
        const c = node as HTMLCanvasElement;
        const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
        return data.some((value) => value > 0);
      }),
    )
    .toBe(true);
  // Around Home there is one note: it is at the top of the circle.
  await page.getByRole('button', { name: 'This note', exact: true }).click();
  await canvas.focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page.locator('.om-place')).toHaveText('Plan.md');

  // The open note is in the middle of the picture.
  await page.locator('.om-row[data-path="Home.md"]').click();
  await expect(page.locator('.om-place')).toHaveText('Home.md');
  await page.keyboard.press(`${mod}+Shift+g`);
  await page.getByRole('button', { name: 'This note', exact: true }).click();
  const box = (await canvas.boundingBox())!;
  const top = await canvas.evaluate((node) => {
    const c = node as HTMLCanvasElement;
    const { data } = c.getContext('2d')!.getImageData(Math.floor(c.width / 2), 0, 1, c.height);
    let y = 0;
    while (y < c.height && data[y * 4 + 3] === 0) y++;
    return y / (c.height / c.clientHeight);
  });
  await page.mouse.click(box.x + box.width / 2, box.y + top + 2);
  await expect(page.locator('.om-place')).toHaveText('Plan.md');
});

test('a sideways swipe on a trackpad and the keys change the columns', async ({ page }) => {
  const [library, list] = [page.locator('.om-nav'), page.locator('.om-list')];
  await list.hover();
  await page.mouse.wheel(300, 0);
  await expect(library).toBeHidden();
  await expect(list).toBeVisible();
  await page.waitForTimeout(300); // the next gesture
  await page.mouse.wheel(300, 0);
  await expect(list).toBeHidden();
  await page.keyboard.press(isMac ? 'Control+3' : 'Alt+3');
  await expect(library).toBeVisible();
  await page.reload();
  await expect(library).toBeVisible();
});

test('two buttons show and hide the two sidebars, each on its own', async ({ page }) => {
  const [library, list, note] = [page.locator('.om-nav'), page.locator('.om-list'), page.locator('.om-note')];
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const width = async (): Promise<number> => (await note.boundingBox())!.width;
  const both = await width();
  await button('Hide the note list').click();
  await expect(list).toBeHidden();
  await expect(library).toBeVisible();
  expect(await width()).toBeCloseTo(both + 300, 0);
  await page.reload();
  await expect(list).toBeHidden();
  await button('Hide the library').click();
  await expect(library).toBeHidden();
  expect(await width()).toBe(page.viewportSize()!.width);
  await button('Show the note list').click();
  await expect(list).toBeVisible();
  await expect(library).toBeHidden();
  await page.keyboard.press(isMac ? 'Control+Meta+s' : 'Control+Alt+s');
  await expect(library).toBeVisible();

  // On a small window the library slides over the notes, also without the list.
  await page.setViewportSize({ width: 900, height: 800 });
  await button('Hide the note list').click();
  await expect(list).toBeHidden();
  await button('Show the library').click();
  await expect(library).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
  // A phone starts with the list, whatever the wide window had.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list).toBeVisible();
});

test('a section folds in Live and Source, and typewriter mode keeps the line in the middle', async ({ page }) => {
  await seed(page, { 'Long.md': `# Long\n\n## First\n\nhidden words\n\n## Second\n\n${'line\n\n'.repeat(120)}` });
  await open(page, 'Long');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const text = page.locator('.cm-content');
  for (const kind of ['Live', 'Source']) {
    if (kind === 'Source') {
      await page.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitemradio', { name: 'Edit as plain Markdown' }).click();
      await expect(page.locator('.cm-line', { hasText: '## First' })).toBeVisible();
    }
    const first = page.locator('.cm-line', { hasText: 'First' });
    await first.hover();
    const arrow = first.locator('.om-fold');
    await expect(arrow).toHaveCSS('opacity', '1');
    // In the window, and beside the text.
    const [box, line] = [(await arrow.boundingBox())!, (await first.boundingBox())!];
    expect(box.x).toBeGreaterThanOrEqual((await page.locator('.om-surface').boundingBox())!.x);
    expect(box.x).toBeLessThan(line.x);
    await arrow.click();
    await expect(text).not.toContainText('hidden words');
    await arrow.click();
    await expect(text).toContainText('hidden words');
  }
  await page.keyboard.press(isMac ? 'Control+Meta+t' : 'Control+Shift+Y');
  await expect(page.locator('.om-toast')).toContainText('Typewriter mode is on');
  await page.locator('.cm-line', { hasText: 'Second' }).click();
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.type('here');
  const [line, pane] = [(await page.locator('.cm-line', { hasText: 'here' }).boundingBox())!, (await page.locator('.cm-scroller').boundingBox())!];
  expect(Math.abs(line.y + line.height / 2 - (pane.y + pane.height / 2))).toBeLessThan(60);
});

test('Live draws tables, images, diagrams and formulas, and a click opens their text', async ({ page }) => {
  const note = '# Blocks\n\ntext\n\n| Name | Count |\n| :-- | --: |\n| **Pens** | 12 |\n\n![Dot](assets/dot.png)\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n$$\nx^2\n$$\n\n| <img src=x onerror="window.hacked=1"> |\n|-|\n\nend\n';
  await seed(page, { 'Blocks.md': note });
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    canvas.getContext('2d')!.fillRect(0, 0, 40, 40);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)));
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('assets', { create: true });
    const file = await (await folder.getFileHandle('dot.png', { create: true })).createWritable();
    await file.write(blob);
    await file.close();
  });
  await open(page, 'Blocks');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const live = page.locator('.cm-content');
  await expect(live.locator('.om-drawn-table td strong')).toHaveText('Pens');
  await expect(live.locator('.om-drawn-diagram svg')).toBeVisible();
  await expect(live.locator('.om-drawn-math math')).toBeVisible();
  // The file of the library, not a broken image.
  await expect.poll(() => live.locator('.om-drawn-image img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(40);
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);

  await live.locator('.om-drawn-table td', { hasText: '12' }).click();
  await expect(live.locator('.om-drawn-table')).toHaveCount(1); // the other one
  await page.keyboard.type('3');
  await expect.poll(() => stored(page, 'Blocks.md')).toBe(note.replace('| 12 |', '| 123 |'));
  // Down out of the table: it is drawn again, with the new number.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(live.locator('.om-drawn-table td', { hasText: '123' })).toBeVisible();
  // And up into it again, with the keyboard alone.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
  await expect(live.locator('.om-drawn-table')).toHaveCount(1);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a diagram is readable in the ${colorScheme} theme, in Read and in Live`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await seed(page, { 'D.md': '# D\n\n```mermaid\ngraph LR\n  A -->|yes| B\n  subgraph Group\n    B --> C{ask}\n  end\n```\n' });
    await page.locator('.om-row[data-path="D.md"]').click();
    for (const view of ['Read', 'Edit']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      const svg = page.locator(view === 'Read' ? '.onemark-preview-pane svg.pele' : '.om-drawn svg.pele');
      await expect(svg).toBeVisible();
      // The text of each box against the box: WCAG asks for 4.5.
      const ratios = await svg.evaluate((node) => {
        const light = (colour: string): number => {
          const channels = colour.match(/[\d.]+/g)!.slice(0, 3).map((value) => {
            const c = Number(value) / 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
        };
        return [...node.querySelectorAll('.pele-node')].map((box) => {
          const back = light(getComputedStyle(box.querySelector('rect, polygon, path')!).fill);
          const text = light(getComputedStyle(box.querySelector('text')!).fill);
          return (Math.max(back, text) + 0.05) / (Math.min(back, text) + 0.05);
        });
      });
      expect(ratios).toHaveLength(3);
      for (const ratio of ratios) expect(ratio).toBeGreaterThan(4.5);
    }
  });
}

test('a table is written with the keyboard and changed with its bar', async ({ page, context, browserName }) => {
  await seed(page, { 'T.md': '# T\n\nintro\n' });
  await page.locator('.om-row[data-path="T.md"]').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.cm-line', { hasText: 'intro' }).click();
  await page.keyboard.press('End');
  await page.locator('.onemark-formatting-bar').getByRole('button', { name: 'Table', exact: true }).click();
  const bar = page.getByRole('group', { name: 'Table' });
  await expect(bar).toBeVisible();
  // Every button is on the screen, in a small and in a big window.
  for (const width of [1000, 1600]) {
    await page.setViewportSize({ width, height: 720 });
    const last = (await bar.getByRole('button').last().boundingBox())!;
    expect(last.x + last.width).toBeLessThanOrEqual(width);
  }
  await page.keyboard.type('Pens');
  await page.keyboard.press('Tab');
  await page.keyboard.type('12');
  await bar.getByRole('button', { name: 'Align column right' }).click();
  await page.keyboard.press('Tab');
  await bar.getByRole('button', { name: 'Delete column' }).click();
  await page.keyboard.press('Enter');
  await page.keyboard.type('3');
  await expect.poll(() => stored(page, 'T.md')).toBe('# T\n\nintro\n\n| A    |   B |\n| ---- | --: |\n| Pens |  12 |\n|      | 3    |\n');
  if (browserName === 'chromium') {
    // Only Chromium lets a test read the clipboard.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await bar.getByRole('button', { name: 'Copy table as HTML' }).click();
    await expect(page.getByText('Table copied as HTML')).toBeVisible();
    const html = await page.evaluate(async () => (await (await navigator.clipboard.read())[0]!.getType('text/html')).text());
    expect(html).toMatch(/<table[\s\S]*Pens[\s\S]*align="right"[\s\S]*12/);
    expect(html).not.toMatch(/class=|data-/);
    await page.locator('.cm-line', { hasText: '| 3' }).click();
    await page.keyboard.press('End');
  }
  // An empty row ends the table, and then the table is drawn.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('after');
  await expect(bar).toBeHidden();
  await expect(page.locator('.om-drawn-table td', { hasText: '12' })).toBeVisible();
});

test('several notes are chosen and deleted, and one tag fills the app', async ({ page }) => {
  await seed(page, { 'a.md': '# Alpha\n\n#work', 'b.md': '# Beta\n\n#work/x', 'c.md': '# Gamma\n\n#home' });
  const row = (path: string) => page.locator(`.om-row[data-path="${path}"]`);
  await row('a.md').click({ modifiers: [mod] });
  await row('c.md').click({ modifiers: [mod] });
  const bar = page.getByRole('toolbar', { name: 'Selected notes' });
  await expect(bar).toContainText('2 notes');
  await expect(row('a.md')).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Delete' }).click();
  await expect(row('a.md')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row('a.md')).toBeVisible();
  await expect(row('c.md')).toBeVisible();

  await page.locator('.om-nav-row', { hasText: 'work' }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Show only this tag' }).click();
  await expect(page.locator('.om-row')).toHaveCount(2);
  await expect(page.locator('.om-list-title')).toHaveText('#work');
  await page.getByLabel('Search notes').fill('gamma');
  await expect(page.locator('.om-row')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.om-row')).toHaveCount(2);
  await page.locator('.om-library-button').click();
  await page.getByRole('menuitem', { name: 'Leave #work' }).click();
  await expect(page.locator('.om-row')).toHaveCount(4);
});

test('the archive hides a note until it is opened, and gives it back', async ({ page }) => {
  await seed(page, { 'a.md': '# Alpha\n\n#gone', 'b.md': '# Beta\n\n[[a]]' });
  const row = (path: string) => page.locator(`.om-row[data-path="${path}"]`);
  const entry = page.locator('.om-nav-row', { hasText: 'Archive' });
  await expect(entry).toHaveCount(0);
  await row('a.md').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
  await expect(row('a.md')).toHaveCount(0);
  await expect.poll(() => stored(page, 'Archive/a.md')).toContain('# Alpha');
  await expect(page.locator('.om-nav-row', { hasText: 'gone' })).toHaveCount(0);
  await page.getByLabel('Search notes').fill('alpha');
  await expect(page.locator('.om-row')).toHaveCount(0);
  await page.reload();
  await expect(row('b.md')).toBeVisible();
  await expect(row('Archive/a.md')).toHaveCount(0);

  await entry.click();
  await row('Archive/a.md').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Take out of the archive' }).click();
  await expect(row('a.md')).toBeVisible();
  await expect(entry).toHaveCount(0);
  await expect.poll(() => stored(page, 'a.md')).toContain('# Alpha');
});

test('a list item moves with the mouse, its sub-items go with it, and its box does not tick', async ({ page }) => {
  await seed(page, { 'l.md': '# List\n\n- one\n  - kid\n- two\n- [ ] three\n\n1. first\n2. second\n\nend\n' });
  await open(page, 'List');
  await edit(page); // the cursor lands in the middle of the text
  await page.locator('.cm-line', { hasText: 'end' }).click();
  const text = (): Promise<string> => page.locator('.cm-content').innerText();
  const line = (name: string) => page.locator('.cm-line', { hasText: name });
  const middle = async (what: ReturnType<typeof line>) => {
    const box = (await what.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, low: box.y + box.height - 3, high: box.y + 3 };
  };
  const press = async (what: ReturnType<typeof line>): Promise<{ x: number }> => {
    const from = await middle(what);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 10);
    return from;
  };

  // Escape leaves everything as it was.
  let from = await press(line('one').locator('.ol-bullet'));
  await page.mouse.move(from.x, (await middle(line('two'))).low, { steps: 4 });
  await expect(page.locator('.om-drop-line')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.om-drop-line')).toHaveCount(0);
  await page.mouse.up();

  from = await press(line('one').locator('.ol-bullet'));
  await page.mouse.move(from.x, (await middle(line('two'))).low, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => stored(page, 'l.md')).toContain('- two\n- one\n  - kid\n- [ ] three');

  // Down and up on the box of a task: it moves, and it stays open.
  from = await press(line('three').locator('.onemark-task-box'));
  await page.mouse.move(from.x, (await middle(line('two'))).high, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => stored(page, 'l.md')).toContain('\n\n- [ ] three\n- two\n- one\n  - kid\n');
  await line('three').locator('input').click();
  await expect.poll(() => stored(page, 'l.md')).toContain('- [x] three');

  // A number, by the text itself.
  const second = (await line('second').boundingBox())!;
  await page.mouse.move(second.x + 9, second.y + second.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x + 9, (await middle(line('first'))).high, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => stored(page, 'l.md')).toContain('1. second\n2. first\n');
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(text).toMatch(/first[\s\S]*second/);
});

test('a picture gets a width by its corner or the keys, Read shows it, and Undo takes it back', async ({ page }) => {
  const red = 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAMAAAC7IEhfAAAAA1BMVEX/AAAZ4gk3AAAAFUlEQVQ4y2NgGAWjYBSMglEwCmgHAAZoAAE5et71AAAAAElFTkSuQmCC';
  const markdown = `# Pic\n\n![red](data:image/png;base64,${red})\n\nend`;
  await seed(page, { 'Pic.md': markdown });
  await open(page, 'Pic');
  await edit(page);
  await page.locator('.cm-line', { hasText: 'end' }).last().click();
  const handle = page.getByRole('slider', { name: 'Width of the picture' });
  await expect(handle).toHaveAttribute('aria-valuenow', '40');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 14, box.y + 14);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 20, { steps: 4 });
  await page.mouse.move(box.x + 94, box.y + 30, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => stored(page, 'Pic.md')).toContain(`<img src="data:image/png;base64,${red}" alt="red" width="200">`);
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => stored(page, 'Pic.md')).toContain('width="220"');
  await expect(handle).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => stored(page, 'Pic.md')).toContain('width="200"');
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect.poll(async () => (await page.locator('.onemark-preview-pane img').boundingBox())?.width).toBe(200);
  await edit(page);
  await page.locator('.cm-line', { hasText: 'end' }).last().click();
  for (let i = 0; i < 3; i++) await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => stored(page, 'Pic.md')).toBe(markdown);
});

test('find in Read: a small note, a word over two marks, and the far end of a big one', async ({ page }) => {
  const far = Array.from({ length: 4000 }, (_, i) => `Paragraph ${i} of a long note with some words in it.\n\n`).join('');
  await seed(page, { 'Small.md': '# Small\n\nOne gar**den**, two Gardens.\n\n```\ngarden()\n```\n', 'Big.md': `# Big\n\nneedle\n\n${far}The last needle.\n` });
  await open(page, 'Small');
  await expect(page.locator('.markdown-body h1')).toHaveText('Small');
  await page.keyboard.press(`${mod}+f`);
  const field = page.getByRole('searchbox', { name: 'Find in this note' });
  await field.fill('garden');
  const state = page.locator('.om-find-state');
  await expect(state).toHaveText('1 of 3');
  await page.keyboard.press('Enter');
  await expect(state).toHaveText('2 of 3');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  await expect(state).toHaveText('3 of 3');
  const marked = () => page.evaluate(() => {
    const now = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights?.get('om-find-now');
    return String([...(now ?? [getSelection()!.getRangeAt(0)])][0]);
  });
  expect(await marked()).toBe('garden');
  await field.fill('nowhere');
  await expect(state).toHaveText('Nothing found');
  await page.keyboard.press('Escape');
  await expect(field).toBeHidden();

  await open(page, 'Big');
  await expect(page.locator('.markdown-body h1')).toHaveText('Big');
  await page.keyboard.press(`${mod}+f`);
  await field.fill('needle');
  await expect(state).toHaveText('1 of 2');
  await page.getByRole('button', { name: 'Next match' }).click();
  await expect(state).toHaveText('2 of 2');
  await expect(page.getByText('The last needle.')).toBeInViewport();
  await expect.poll(marked).toBe('needle');
  // In the editor the same command opens the panel with Replace.
  await edit(page);
  await page.keyboard.press(`${mod}+f`);
  await expect(page.locator('.cm-search')).toBeVisible();
});

test('folders that are there already: a second note in the archive, and a folder that gets a new name', async ({ page }) => {
  await seed(page, { 'a.md': '# A', 'b.md': '# B', 'docs/c.md': '# C' });
  for (const name of ['a.md', 'b.md']) {
    await page.locator(`.om-row[data-path="${name}"]`).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
    await expect.poll(() => stored(page, `Archive/${name}`)).toContain('#');
  }
  await page.locator('.om-nav-row', { hasText: 'docs' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  await page.getByRole('dialog').locator('input').fill('papers');
  await page.keyboard.press('Enter');
  await expect.poll(() => stored(page, 'papers/c.md')).toBe('# C');
});

test('a deleted note waits in the trash, also after a reload, and goes back to its folder', async ({ page }) => {
  await seed(page, { 'docs/Plan.md': '# Plan\n\nkeep me' });
  await page.locator('.om-row[data-path="docs/Plan.md"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.om-row[data-path="docs/Plan.md"]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.om-row').first()).toBeVisible();
  await page.getByRole('button', { name: /^Trash/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('from docs');
  // The dialog fades in, and a colour on the way is none that a user reads.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const { violations } = await new AxeBuilder({ page }).include('.om-trash').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await dialog.getByRole('button', { name: 'Put back Plan' }).click();
  await expect(page.locator('.markdown-body h1')).toHaveText('Plan');
  expect(await stored(page, 'docs/Plan.md')).toBe('# Plan\n\nkeep me');
  await expect(page.getByRole('button', { name: /^Trash/ })).toHaveCount(0);
  // A whole folder, and back with Undo.
  await page.locator('.om-nav-row', { hasText: 'docs' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByRole('button', { name: 'Delete folder' }).click();
  await expect.poll(() => stored(page, 'docs/Plan.md')).toBeNull();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => stored(page, 'docs/Plan.md')).toBe('# Plan\n\nkeep me');
});

test('a note in its own window: links work, and both windows show the same text', async ({ page, context }) => {
  await seed(page, { 'docs/Plan.md': '# Plan\n\n[[Goal]]', 'Goal.md': '# Goal' });
  await open(page, 'Plan');
  await page.locator('.om-row[data-path="docs/Plan.md"]').click({ button: 'right' });
  const [other] = await Promise.all([context.waitForEvent('page'), page.getByRole('menuitem', { name: 'Open in new window' }).click()]);
  await expect(other.locator('.markdown-body h1')).toHaveText('Plan');
  await expect(other.locator('.om-nav, .om-list')).toHaveCount(0);
  await edit(other);
  await other.locator('.cm-content').press(`${mod}+a`);
  await other.keyboard.type('# Changed there');
  await expect(page.locator('.markdown-body h1')).toHaveText('Changed there');
  await other.locator('.cm-content').press(`${mod}+z`);
  await other.getByRole('button', { name: 'Read', exact: true }).click();
  await other.locator('.markdown-body a.om-wikilink').click();
  await expect(other.locator('.markdown-body h1')).toHaveText('Goal');
});

test('a note downloads as a page', async ({ page }) => {
  await seed(page, { 'a.md': '# Alpha\n\n**bold**' });
  await page.locator('.om-row[data-path="a.md"]').click({ modifiers: [mod] });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('toolbar', { name: 'Selected notes' }).getByRole('button', { name: 'Export' }).click()
      .then(() => page.getByRole('button', { name: 'Web page (HTML)' }).click()),
  ]);
  expect(download.suggestedFilename()).toBe('a.html');
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).toString()).toMatch(/<!doctype html>[\s\S]*<strong>bold<\/strong>/i);
});

test('text size and line height change Read and Live alike', async ({ page }) => {
  await open(page, 'Welcome');
  const size = (selector: string) =>
    page.locator(selector).first().evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.fontSize, String(Math.round((parseFloat(style.lineHeight) / parseFloat(style.fontSize)) * 100) / 100)];
    });
  await page.keyboard.press(`${mod}+,`);
  await page.getByRole('button', { name: 'Bigger text' }).click();
  await page.getByRole('button', { name: 'Bigger text' }).click();
  await page.getByRole('button', { name: 'Loose', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect.poll(() => size('.markdown-body p')).toEqual(['18px', '1.8']);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.locator('.om-drawn-table')).toBeVisible();
  expect(await size('.cm-line:has-text("Your notes are")')).toEqual(['18px', '1.8']);
  const gap = () => page.locator('.cm-line:has(> br:only-child)').first().evaluate((node) => node.getBoundingClientRect().height);
  const medium = await gap();
  await page.keyboard.press(`${mod}+,`);
  await page.getByRole('button', { name: 'Small', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  expect(await gap()).toBeLessThan(medium * 0.6);
  await page.reload();
  await open(page, 'Welcome');
  await expect.poll(() => size('.markdown-body p')).toEqual(['18px', '1.8']);
  await expect(page.locator('.markdown-body p').first()).toHaveCSS('margin-bottom', '9px');
});

test('a canvas: cards, lines, a note, and all of it is there after a reload', async ({ page }) => {
  await seed(page, { 'Plan.md': '# Plan\n\n- [ ] ship\n' });
  await page.getByRole('button', { name: 'New canvas' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Board');
  await page.getByRole('button', { name: 'Create' }).click();
  const stage = page.getByRole('application', { name: /^Canvas Board/ });
  await expect(stage).toBeVisible();
  const box = (await stage.boundingBox())!;
  await page.mouse.dblclick(box.x + 250, box.y + 200);
  await page.keyboard.type('**First** <img src=x onerror="window.hacked=1">');
  await page.keyboard.press('Escape');
  const first = page.locator('.om-card').first();
  await expect(first.locator('strong')).toHaveText('First');
  await page.getByRole('button', { name: 'Add a note or an image' }).click();
  await page.getByPlaceholder('Add a note or an image').fill('plan');
  await expect(page.locator('.om-palette-row')).toHaveCount(1);
  await page.keyboard.press('Enter');
  const note = page.locator('.om-card-file');
  await expect(note).toContainText('ship');

  // A line from the right side of the first card to the note.
  await first.hover();
  const dot = (await first.locator('[data-side="right"]').boundingBox())!;
  const target = (await note.boundingBox())!;
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 60, target.y + 60, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.om-canvas-lines > g')).toHaveCount(1);
  // Move the first card.
  const before = (await first.boundingBox())!;
  await page.mouse.move(before.x + 40, before.y + 60);
  await page.mouse.down();
  await page.mouse.move(before.x + 10, before.y + 160, { steps: 5 });
  await page.mouse.up();
  expect((await first.boundingBox())!.y).toBeCloseTo(before.y + 100, 0);
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
  await expect.poll(async () => JSON.parse((await stored(page, 'Board.canvas')) ?? '{}').edges?.length).toBe(1);

  await page.reload();
  await page.locator('.om-nav-row', { hasText: 'Board' }).click();
  await expect(page.locator('.om-card')).toHaveCount(2);
  await page.locator('.om-card-file').dblclick({ position: { x: 100, y: 200 } });
  await expect(page.locator('.om-place')).toHaveText('Plan.md');
});

test('an embed shows a note, a section and a picture, in Read and in Live', async ({ page }) => {
  await seed(page, {
    'Home.md': '# Home\n\n![[Plan#Goals]]\n\n![[dot.png|30]]\n\nend\n',
    'docs/Plan.md': '# Plan\n\nintro\n\n## Goals\n\n<img src=x onerror="window.hacked=1"> reach the **top**\n\n## Next\n\nlater\n',
  });
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    canvas.getContext('2d')!.fillRect(0, 0, 40, 40);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)));
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('pics', { create: true });
    const file = await (await folder.getFileHandle('dot.png', { create: true })).createWritable();
    await file.write(blob);
    await file.close();
  });
  await page.locator('.om-row[data-path="Home.md"]').click();
  const check = async (where: string): Promise<void> => {
    const embed = page.locator(`${where} .om-embed`);
    await expect(embed.locator('strong')).toHaveText('top');
    await expect(embed).not.toContainText('intro');
    await expect(embed).not.toContainText('later');
    await expect.poll(() => page.locator(`${where} img[alt="dot.png"]`).evaluate((img) => [(img as HTMLImageElement).naturalWidth, (img as HTMLImageElement).width])).toEqual([40, 30]);
  };
  await check('.onemark-preview-pane');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await check('.cm-content');
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
  await page.locator('.cm-line', { hasText: 'end' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' :rock');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('rocket');
  // For 75 ms the editor takes no Enter for a new list: nobody read it yet.
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await expect(page.locator('.cm-content')).toContainText('🪨');
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await page.locator('.onemark-preview-pane .om-embed-title').click();
  await expect(page.locator('.om-place')).toContainText('Plan.md');
});

test('a folder of the computer opens again after a reload', async ({ browserName, playwright, baseURL }) => {
  test.skip(browserName !== 'chromium', 'only Chromium opens folders');
  // Chromium crashes in a private window, the normal kind of a test, when it
  // reads a stored folder. A profile on the disk is what a user has.
  const profile = mkdtempSync(join(tmpdir(), 'onemark-chromium-'));
  const context = await playwright.chromium.launchPersistentContext(profile, { baseURL: baseURL as string });
  const page = await context.newPage();
  // A folder of the browser storage stands for one on the disk: same handle, no dialog.
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Disk', { create: true }),
    });
  });
  await start(page);
  await seed(page, { 'Disk/Inside.md': '# Inside\n' });
  const menu = async (name: string): Promise<void> => {
    await page.locator('.om-library-button').click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await menu('Open folder…');
  await expect(page.locator('.om-library-button')).toHaveText('Disk');
  await expect(page.locator('.om-row')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.om-library-button')).toHaveText('Disk');
  await expect(page.locator('.om-row')).toHaveText(/Inside/);
  await menu('My notes');
  await expect(page.locator('.om-library-button')).toHaveText('My notes');
  await page.reload();
  await expect(page.locator('.om-library-button')).toHaveText('My notes');
  await menu('Open Disk');
  await expect(page.locator('.om-library-button')).toHaveText('Disk');
  await expect(page.locator('.om-row')).toHaveCount(1);
  await expect(page.locator('.om-row')).toHaveText(/Inside/);
  await context.close();
  rmSync(profile, { recursive: true, force: true });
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

test('the palette opens again right after it closed', async ({ page }) => {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(`${mod}+Shift+P`);
    await expect(page.getByRole('combobox')).toBeVisible();
    await page.waitForTimeout(150); // the same command twice in 100 ms counts once
    const open = await page.evaluate(async () => {
      const mac = /Mac/.test(navigator.platform);
      document.querySelector<HTMLDialogElement>('.om-palette')!.close();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', code: 'KeyP', shiftKey: true, metaKey: mac, ctrlKey: !mac, bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      return document.querySelectorAll('.om-palette[open]').length;
    });
    expect(open).toBe(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('combobox')).toHaveCount(0);
  }
});

test('shows the lock only on a protected note, and nothing else that is hidden', async ({ page }) => {
  await open(page, 'Welcome');
  const lock = page.getByRole('button', { name: 'This note is protected from changes' });
  await expect(page.locator('.markdown-body h1')).toBeVisible();
  await expect(lock).toBeHidden();
  // A `display` in the sheet wins over the rule of the browser for `hidden`.
  const shown = await page.evaluate(() => [...document.querySelectorAll('[hidden]')].filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.outerHTML.slice(0, 120)));
  expect(shown).toEqual([]);

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitemradio', { name: 'Protect from changes' }).click();
  await expect(lock).toBeVisible();
});

test('a script in a note never runs', async ({ page }) => {
  await paste(page, '# X\n\n<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>\n\n[[<img src=x onerror=window.hacked=1>]]\n');
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.locator('.markdown-body h1')).toHaveText('X');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
});
