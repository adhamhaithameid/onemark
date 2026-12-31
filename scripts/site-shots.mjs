#!/usr/bin/env node
/**
 * Takes the pictures of the website from the real app, light and dark:
 * apps/marketing/public/shots/{library,quick}-{light,dark}.webp and card.png.
 * Run it after a change of the interface. The app must be built and served:
 *   pnpm --filter @onemark/web dev:preview   (another terminal)
 *   node scripts/site-shots.mjs [http://localhost:4173/]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { chromium } = createRequire(join(root, 'apps/web/package.json'))('@playwright/test');
const address = process.argv[2] ?? 'http://localhost:4173/';
const out = join(root, 'apps/marketing/public/shots');
mkdirSync(out, { recursive: true });

const quick = (color, body) => `---\ncolor: ${color}\n---\n\n${body}\n`;
const NOTES = {
  'Reading list.md': '# Reading list\n\n#books\n\n- [x] The Design of Everyday Things\n- [ ] A Philosophy of Software Design\n',
  'Travel/Aswan.md': '# Aswan in February\n\n#travel/egypt\n\nThe night train, then the boat to [[Philae]].\n',
  'Travel/Philae.md': '# Philae\n\n#travel/egypt\n\nGo early: the boats are full after ten.\n',
  'Recipes/Koshari.md': '# Koshari\n\n#recipes\n\nRice, lentils, pasta, crisp onions and tomato sauce.\n',
  'Work/Launch plan.md':
    '# Launch plan\n\nThe site goes first, and the app follows a week later. Notes from the last call are in [[Reading list]]. #work/launch\n\n- [x] Choose the name\n- [x] Write the first page\n- [ ] Ask three people to try it\n\n| Step | Who | When |\n|---|---|---|\n| Website | Adham | 12 January |\n| First release | Adham | 19 January |\n\n> [!TIP]\n> Each note is a file in your folder, so every editor can open it.\n\n```js\nconst days = (launch - today) / 86_400_000;\n```\n',
  'Quick Notes/Milk.md': quick('yellow', 'On the way home\n\n- [x] Milk\n- [ ] Bread\n- [ ] Coffee'),
  'Quick Notes/Call.md': quick('pink', 'Call Mona about the flat before Thursday.'),
  'Quick Notes/Idea.md': quick('blue', '## Idea for the site\n\nLet the *page* wear the theme that you choose.'),
  'Quick Notes/Wifi.md': quick('green', 'Wifi for guests: `mango-boat-42`'),
  'Quick Notes/Arabic.md': quick('purple', 'موعد الطبيب يوم الأحد الساعة ٥'),
  'Quick Notes/Quote.md': quick('grey', '> Make it work, make it right, make it fast.'),
  'Quick Notes/Train.md': quick('orange', 'Night train: carriage 4, beds 11 and 12.'),
};

const browser = await chromium.launch();
for (const colorScheme of ['light', 'dark']) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, deviceScaleFactor: 2, colorScheme });
  const page = await context.newPage();
  await page.goto(address);
  await page.locator('.om-row').first().waitFor();
  await page.evaluate(async (notes) => {
    const store = await navigator.storage.getDirectory();
    for await (const name of store.keys()) await store.removeEntry(name, { recursive: true });
    for (const [path, text] of Object.entries(notes)) {
      const parts = path.split('/');
      let folder = store;
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
      const file = await (await folder.getFileHandle(parts.at(-1), { create: true })).createWritable();
      await file.write(text);
      await file.close();
    }
  }, NOTES);
  await page.reload();
  await page.locator('.om-row', { hasText: 'Launch plan' }).click();
  await page.locator('.markdown-body h1').waitFor();
  await page.waitForTimeout(800);
  /** Chromium writes WebP only through a canvas, and it is a third of the PNG. */
  const save = async (name) => {
    const png = (await page.screenshot()).toString('base64');
    const webp = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      canvas.getContext('2d').drawImage(image, 0, 0);
      return canvas.toDataURL('image/webp', 0.86).split(',')[1];
    }, png);
    writeFileSync(join(out, `${name}-${colorScheme}.webp`), Buffer.from(webp, 'base64'));
  };
  await save('library');
  if (colorScheme === 'light') {
    await page.setViewportSize({ width: 1200, height: 630 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, 'card.png'), scale: 'css' });
    await page.setViewportSize({ width: 1360, height: 850 });
  }
  await page.getByRole('button', { name: 'Quick notes', exact: true }).click();
  await page.locator('.om-quick-card').nth(6).waitFor();
  await page.waitForTimeout(800);
  await save('quick');
  await context.close();
}
await browser.close();
console.log(`pictures are in ${out}`);
