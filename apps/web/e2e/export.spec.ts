/** Exported files, made by a real browser under the real content policy. */
import { expect, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

import { open, seed, start, test } from './helpers';

const NOTE = `# Garden plan

A **bold** text, a [link](https://example.com), \`code\` and $x^2$. #garden

![red](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAMAAAC7IEhfAAAAA1BMVEX/AAAZ4gk3AAAAFUlEQVQ4y2NgGAWjYBSMglEwCmgHAAZoAAE5et71AAAAAElFTkSuQmCC)

## Steps

1. Dig
   - [x] deep
2. Water

| Plant | Row |
|---|--:|
| Bean | 1 |

\`\`\`mermaid
graph LR; Seed --> Plant
\`\`\`

\`\`\`ts
const a = 1; // <b>
\`\`\`

> خطة العمل
`;

async function save(page: Page, kind: string): Promise<{ name: string; bytes: Buffer }> {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Export…' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: kind }).click()]);
  if (process.env['OM_KEEP']) await download.saveAs(`${process.env['OM_KEEP']}/${test.info().project.name}-${download.suggestedFilename()}`);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

test('a note becomes a Word file, a book and a picture', async ({ page }) => {
  await start(page);
  await seed(page, { 'Garden.md': NOTE });
  await open(page, 'Garden');

  const word = await save(page, 'Word (DOCX)');
  expect(word.name).toBe('Garden.docx');
  const wordFiles = unzipSync(word.bytes);
  const text = strFromU8(wordFiles['word/document.xml']!);
  for (const part of ['Heading1', 'Garden plan', 'x^2', 'w:tblHeader', '<w:bidi/>', 'const a = 1; // &lt;b&gt;']) expect(text).toContain(part);
  // The picture and the diagram, both as PNG.
  expect(Object.keys(wordFiles).filter((name) => /^word\/media\/.*\.png$/.test(name))).toHaveLength(2);

  const book = await save(page, 'Book (EPUB)');
  expect(book.name).toBe('Garden.epub');
  const chapter = strFromU8(unzipSync(book.bytes)['OEBPS/note.xhtml']!);
  for (const part of ['<math', '<svg', 'src="image-1.png"']) expect(chapter).toContain(part);

  const picture = await save(page, 'Picture (JPG)');
  expect(picture.name).toBe('Garden.jpg');
  const seen = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const pen = canvas.getContext('2d')!;
    pen.drawImage(image, 0, 0);
    const { data: pixels } = pen.getImageData(0, 0, canvas.width, canvas.height);
    let red = 0;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
      if (r > 230 && g < 40 && b < 40) red++;
      if (r < 90 && g < 90 && b < 90) dark++;
    }
    return { width: canvas.width, height: canvas.height, red, dark };
  }, picture.bytes.toString('base64'));
  expect(seen.width).toBe(1600);
  expect(seen.height).toBeGreaterThan(1000);
  expect(seen.red).toBeGreaterThan(5000); // the picture of 80 × 80 pixels
  expect(seen.dark).toBeGreaterThan(3000); // the text
});
