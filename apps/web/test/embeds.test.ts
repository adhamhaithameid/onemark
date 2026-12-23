// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadEmbeds, sectionOf, type EmbedSources } from '../src/embeds.js';
import { fillTemplate, isoDate } from '../src/templates.js';

const NOTES: Record<string, string> = {
  'Plan.md': '---\ntitle: x\n---\n# Plan\n\nintro\n\n## Goals ##\n\n```sh\n# not a heading\n```\n\ngoal\n\n### Deep\n\nd\n\n## Next\n\nn\n',
  'Loop.md': 'loop ![[Loop]]',
};
let sources: { [K in keyof EmbedSources]: ReturnType<typeof vi.fn> };

beforeEach(() => {
  sources = {
    resolve: vi.fn(async (target: string) => (`${target}.md` in NOTES ? `${target}.md` : null)),
    note: vi.fn(async (path: string) => NOTES[path] ?? null),
    picture: vi.fn(async (target: string) => (target === 'a b.png' ? 'data:image/png;base64,AA' : null)),
    draw: vi.fn(async (markdown: string) => {
      const box = document.createElement('div');
      box.innerHTML = '<h1 id="user-content-x">H</h1><p></p>';
      box.querySelector('p')!.textContent = markdown;
      return box;
    }),
  };
});
const link = (note: string, more = ''): string => `<a class="om-wikilink" data-embed data-note="${note}" ${more}>${note}</a>`;
async function load(html: string, from = 'Home.md', trail = [from]): Promise<HTMLElement> {
  const root = document.createElement('div');
  root.innerHTML = html;
  await loadEmbeds(root, from, trail, sources as unknown as EmbedSources);
  return root;
}

describe('a section', () => {
  const text = NOTES['Plan.md']!;
  it('goes to the next heading of its level, and code is no heading', () => {
    expect(sectionOf(text, 'goals')).toBe('## Goals ##\n\n```sh\n# not a heading\n```\n\ngoal\n\n### Deep\n\nd\n');
    expect(sectionOf(text, 'Next')).toBe('## Next\n\nn\n');
    expect(sectionOf(text, 'Deep')).toBe('### Deep\n\nd\n');
    expect(sectionOf(text, 'not a heading')).toBeNull();
  });
  it('is found by its words, without the marks', () => {
    expect(sectionOf('# A **bold** `x`\nt', 'a bold x')).toContain('t');
    expect(sectionOf('~~~\n# a\n~~~~\n# a\nt', 'a')).toBe('# a\nt');
  });
});

describe('embeds', () => {
  it('show a note without its YAML, with a title that opens it', async () => {
    const root = await load(`<p>${link('Plan')}</p>`);
    const box = root.querySelector<HTMLElement>('.om-embed')!;
    expect(root.querySelector('p > .om-embed')).toBeNull(); // no block in a paragraph
    expect(box.dataset['from']).toBe('Plan.md');
    expect(box.querySelector('a')!.dataset['note']).toBe('Plan');
    expect(sources.draw).toHaveBeenCalledWith(NOTES['Plan.md']!.slice(17), 'Plan.md', ['Home.md', 'Plan.md']);
    expect(box.querySelector('[id]')).toBeNull();
  });

  it('show one section', async () => {
    const root = await load(`<p>see ${link('Plan', 'data-heading="Next"')}</p>`);
    expect(root.querySelector('a')!.textContent).toBe('Plan › Next');
    expect(sources.draw.mock.calls[0]![0]).toBe('## Next\n\nn\n');
    expect(root.querySelector('p')!.textContent).toContain('see ');
  });

  it('show a picture, with its width or its text', async () => {
    const root = await load(`${link('a b.png', 'data-label="300x20"')}${link('a b.png', 'data-label="My cat"')}${link('a b.png')}`);
    const images = [...root.querySelectorAll('img')];
    expect(images.map((image) => [image.alt, image.width, image.height])).toEqual([['a b.png', 300, 20], ['My cat', 0, 0], ['a b.png', 0, 0]]);
  });

  it('stay links when the content is missing, a loop, too deep or broken', async () => {
    for (const html of [link('Gone'), link('gone.png'), link('Plan', 'data-heading="No"')]) {
      expect((await load(html)).querySelector('a')).toBeTruthy();
    }
    expect((await load(link('Loop'), 'Loop.md')).querySelector('.om-embed')).toBeNull();
    expect((await load(link('Plan'), 'd.md', ['a', 'b', 'c', 'd.md'])).querySelector('.om-embed')).toBeNull();
    sources.draw.mockRejectedValue(new Error('no'));
    expect((await load(link('Plan'))).querySelector('.om-embed')).toBeNull();
  });
});

describe('templates', () => {
  const when = new Date(2026, 0, 5, 9, 7);
  it('fill the words of Obsidian and leave the rest', () => {
    expect(isoDate(when)).toBe('2026-01-05');
    expect(fillTemplate('# {{title}} {{ Date }} {{time}}', 'A $& b', when)).toBe('# A $& b 2026-01-05 09:07');
    expect(fillTemplate('{{date:DD.MM.YYYY}} {{time:HH mm}} {{date:D}}', '', when)).toBe('05.01.2026 09 07 5');
    expect(fillTemplate('{{date:dddd, MMMM}} {{date:ddd MMM}}', '', when)).toMatch(/^\p{L}+, \p{L}+ \p{L}+\.? \p{L}+/u);
    expect(fillTemplate('{{name}} {title} {{}}', 'x', when)).toBe('{{name}} {title} {{}}');
  });
});
