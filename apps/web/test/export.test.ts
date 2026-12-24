// @vitest-environment jsdom
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { buildDocx } from '../src/export/docx.js';
import { buildEpub } from '../src/export/epub.js';
import { isRightToLeft, prepare, readPicture } from '../src/export/prepare.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
// jsdom draws no pictures: each has this size.
HTMLImageElement.prototype.decode = async function decode() {
  if (this.src.includes('broken')) throw new Error('no picture');
};
vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1200);
vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(600);

function block(html: string): HTMLElement {
  const node = document.createElement('div');
  node.innerHTML = html;
  return node;
}
const xml = (text: string): Document => {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  expect(doc.querySelector('parsererror')?.textContent ?? '').toBe('');
  return doc;
};

describe('the copy for a file', () => {
  it('names a picture of the web, keeps its own ones and drops dead links', () => {
    const copy = prepare(block(
      `<img src="https://x.example/a.png" alt="Photo"><img src="${PNG}" alt="Own"><img src="gone.png" alt="Gone">` +
      '<a href="Other.md">other</a> <a href="#part">part</a> <a href="#nothing">none</a> <a href="javascript:x">js</a>' +
      '<a href="https://y.example">web</a><h2 id="user-content-part">Part</h2><button>Copy</button>',
    ));
    expect([...copy.querySelectorAll('img')].map((img) => img.alt)).toEqual(['Own']);
    expect([...copy.querySelectorAll('a')].map((a) => `${a.textContent} ${a.getAttribute('href')}`)).toEqual([
      'Photo https://x.example/a.png', 'part #user-content-part', 'web https://y.example',
    ]);
    expect(copy.textContent).toContain('Goneother part none js');
    expect(copy.querySelector('button')).toBeNull();
  });

  it('gives the place of a hidden heading link to the heading', () => {
    const copy = prepare(block('<h2><a class="anchor" id="user-content-goal" href="#goal" aria-hidden="true"></a>Goal</h2><a href="#goal">go</a>'));
    expect(copy.innerHTML).toBe('<h2 id="user-content-goal">Goal</h2><a href="#user-content-goal">go</a>');
  });

  it('knows the side of a text by its first letter', () => {
    expect(['خطة', '1. خطة', 'Plan خطة', '123', ''].map(isRightToLeft)).toEqual([true, true, false, false, false]);
  });

  it('refuses a picture without a size', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValueOnce(0);
    await expect(readPicture(PNG)).rejects.toThrow('no size');
  });
});

describe('a book', () => {
  const now = new Date('2026-12-24T10:00:00.123Z');
  const build = async (html: string, title = 'A & B'): Promise<Record<string, Uint8Array>> =>
    unzipSync(await buildEpub({ title, block: block(html) }, { id: 'one', now, language: 'en' }));

  it('starts with its type, not compressed, and each part is XML', async () => {
    const bytes = await buildEpub({ title: 'A & B', block: block('<h1>One<br>two</h1><p>&nbsp;&lt;</p>') }, { id: 'one', now, language: 'en' });
    expect(strFromU8(bytes.slice(30, 58))).toBe('mimetypeapplication/epub+zip');
    const files = unzipSync(bytes);
    for (const [name, content] of Object.entries(files)) if (/\.(?:xml|opf|xhtml)$/.test(name)) xml(strFromU8(content));
    const book = xml(strFromU8(files['OEBPS/content.opf']!));
    expect(book.getElementsByTagName('dc:title')[0]?.textContent).toBe('A & B');
    expect(book.querySelector('meta')?.textContent).toBe('2026-12-24T10:00:00Z');
  });

  it('takes the headings as contents and the pictures as files', async () => {
    const files = await build(`<h1>One</h1><h2 id="b">Two</h2><img src="${PNG}" alt="x"><img src="data:image/png;base64,broken" alt="Lost"><math><mi>x</mi></math>`);
    const nav = xml(strFromU8(files['OEBPS/nav.xhtml']!));
    expect([...nav.querySelectorAll('nav a')].map((a) => a.getAttribute('href'))).toEqual(['note.xhtml#part-1', 'note.xhtml#b']);
    const note = strFromU8(files['OEBPS/note.xhtml']!);
    expect(note).toContain('src="image-1.png"');
    expect(note).toContain('Lost');
    expect(strFromU8(files['OEBPS/image-1.png']!.slice(1, 4))).toBe('PNG');
    const book = strFromU8(files['OEBPS/content.opf']!);
    expect(book).toContain('href="image-1.png" media-type="image/png"');
    expect(book).toContain('properties="mathml"');
  });

  it('drops what a book may not hold, and turns a note from right to left', async () => {
    const files = await build('<table><tr><td align="center" data-x="1">خطة\u0007</td></tr></table><p id="a">1</p><p id="a">2</p>');
    const note = strFromU8(files['OEBPS/note.xhtml']!);
    expect(note).toContain('dir="rtl"');
    expect(note).toContain('text-align: center');
    expect(note).not.toMatch(/ align=|data-x|\u0007/);
    expect(note.match(/id="a"/g)).toHaveLength(1);
    expect(strFromU8(files['OEBPS/nav.xhtml']!)).toContain('href="note.xhtml"');
  });
});

describe('a Word document', () => {
  const build = async (html: string): Promise<{ text: string; files: Record<string, Uint8Array>; doc: Document }> => {
    const files = unzipSync(await buildDocx({ title: 'Plan', block: block(html) }));
    const text = strFromU8(files['word/document.xml']!);
    return { text, files, doc: xml(text) };
  };
  const paragraphs = (doc: Document): string[] =>
    [...doc.getElementsByTagName('w:p')].map((p) => [...p.getElementsByTagName('w:t')].map((t) => t.textContent).join(''));

  it('has real headings, marks and links', async () => {
    const { text, doc, files } = await build(
      '<h2 id="top">Goal</h2><p>One <strong>bold <em>both</em></strong> <del>old</del> <code>x &lt; 1</code>\n<a href="https://x.example/?a=1&amp;b=2">web</a> <a href="#top">up</a></p>',
    );
    expect(paragraphs(doc)).toEqual(['Goal', 'One bold both old x < 1 web up']);
    expect(text).toContain('w:val="Heading2"');
    expect(text).toMatch(/<w:b\/>.*<w:i\/>/);
    expect(text).toContain('<w:strike/>');
    expect(text).toContain('w:anchor="part_1"');
    expect(text).toContain('w:name="part_1"');
    expect(strFromU8(files['word/_rels/document.xml.rels']!)).toContain('https://x.example/?a=1&amp;b=2');
  });

  it('counts lists again, keeps their start, their depth and the boxes', async () => {
    const { text, doc, files } = await build(
      '<ol start="3"><li>three<ul><li>deep</li></ul></li><li><p>four</p><p>more</p></li></ol><ol><li>new</li></ol><ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> open</li><li></li></ul>',
    );
    expect(paragraphs(doc)).toEqual(['three', 'deep', 'four', 'more', 'new', '☑ done', '☐ open', '']);
    expect(text.match(/<w:numPr>/g)).toHaveLength(5); // not "more", and not the boxes
    const numbering = strFromU8(files['word/numbering.xml']!);
    expect(numbering).toContain('<w:start w:val="3"/>');
    expect(numbering).toContain('◦');
  });

  it('has tables that Word can open, also with short rows', async () => {
    const { doc, text } = await build(
      '<table><thead><tr><th>a</th><th align="right">b</th></tr></thead><tbody><tr><td>1</td></tr><tr><td><ul><li>x</li></ul></td><td></td></tr></tbody></table>',
    );
    const rows = [...doc.getElementsByTagName('w:tr')];
    expect(rows.map((row) => row.getElementsByTagName('w:tc').length)).toEqual([2, 2, 2]);
    for (const cell of doc.getElementsByTagName('w:tc')) expect(cell.lastElementChild?.localName).toBe('p');
    expect(text).toContain('<w:tblHeader/>');
    expect(text).toMatch(/w:jc w:val="(?:right|end)"/);
  });

  it('keeps the lines of code, quotes, lines and formulas', async () => {
    const { doc, text } = await build(
      '<pre><code>a\n  b\n</code></pre><blockquote><p>said</p></blockquote><hr><p><math><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math></p><details><summary>More</summary>text</details>',
    );
    expect(paragraphs(doc)).toEqual(['a  b', 'said', '', 'x^2', 'More', 'text']);
    expect(text.match(/<w:br\/>/g)).toHaveLength(1);
    expect(text).toContain('xml:space="preserve">  b');
  });

  it('fits pictures on the page, and names the ones that do not load', async () => {
    const { text, files, doc } = await build(`<p><img src="${PNG}" alt="Own"></p><p><img src="data:image/png;base64,broken" alt="Lost"></p>`);
    expect(Object.keys(files).filter((name) => name.startsWith('word/media/'))).toHaveLength(1);
    expect(text).toContain('cx="5715000" cy="2857500"'); // 600 × 300
    expect(paragraphs(doc)).toContain('Lost');
  });

  it('writes Arabic from right to left', async () => {
    const { text } = await build('<p>خطة العمل</p>');
    expect(text).toContain('<w:bidi/>');
    expect(text).toContain('<w:rtl/>');
  });
});
