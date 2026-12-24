// @vitest-environment jsdom
import { GFM_OPTIONS } from '@onemark/engine';
import { loadNodeEngine } from '@onemark/engine/node';
import { renderToUnsafeBlocks } from '@onemark/renderer';
import { describe, expect, it } from 'vitest';

import { newPictures } from '../src/plugins/new-pictures.js';

const engine = await loadNodeEngine();
const draw = async (markdown: string): Promise<string[]> => renderToUnsafeBlocks(await engine.parse(markdown, GFM_OPTIONS), { urlPolicy: true });
const added = (after: string, before = ''): Promise<string[]> => newPictures(before, after, draw);

describe('new pictures from the web', () => {
  it.each([
    '![](https://evil.example/?q=secret)',
    '![x][r]\n\n[r]: https://evil.example/a',
    '<img src="https://evil.example/a">',
    '<img src="//evil.example/a">',
    '<img src="https&#58;//evil.example/a">',
    '![](https&colon;//evil.example/a)',
    '<picture><source srcset="https://evil.example/a 2x"><img></picture>',
    'text\n\n<video poster="https://evil.example/a"></video>',
    '<div>\n\n<img\nsrc=https://evil.example/a>\n\n</div>',
    '[![](https://evil.example/a)](note.md)',
  ])('finds %s', async (text) => {
    expect(await added(text)).toEqual(['evil.example']);
  });
  it.each(['<img src="\\\\evil.example/a">', '<img src="https:evil.example/a">'])('finds the odd address %s', async (text) => {
    expect(await added(text)).toHaveLength(1);
  });
  it('finds a picture in a diagram', async () => {
    expect(await added('```mermaid\nflowchart\nA@{ img: "https://evil.example/a" }\n```')).toEqual(['a diagram']);
  });
  it.each(['plain', '![](assets/a.png)', '![](data:image/png;base64,AA)', '[a](https://example.com)', '`![](https://evil.example)`', '```mermaid\nflowchart\nA --> B\n```'])('lets %s pass', async (text) => {
    expect(await added(text)).toEqual([]);
  });
  it('knows the pictures that were there, by their whole address', async () => {
    const old = '![](https://good.example/a)';
    expect(await added(`more ${old}`, old)).toEqual([]);
    expect(await added('![](https://good.example/a?q=secret)', old)).toEqual(['good.example']);
  });
});
