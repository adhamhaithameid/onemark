import { describe, expect, it } from 'vitest';

import { readAppLink, readPageLink } from '../src/app-links.js';
import { quickNoteName, readQuickNote, writeQuickNote } from '../src/quick-notes.js';

describe('the file of a quick note', () => {
  it('goes out and comes back the same', () => {
    const source = writeQuickNote('', { colour: 'blue', body: 'Buy milk\n- [ ] bread' });
    expect(source).toBe('---\ncolor: blue\n---\n\nBuy milk\n- [ ] bread\n');
    expect(readQuickNote(source)).toEqual({ colour: 'blue', body: 'Buy milk\n- [ ] bread\n' });
    expect(writeQuickNote(source, readQuickNote(source))).toBe(source);
  });

  it('keeps the other lines of the front matter, and the spelling of the key', () => {
    const source = '---\ntags: [a]\ncolour: pink\n---\nText\n';
    expect(writeQuickNote(source, { colour: 'green', body: 'New' })).toBe('---\ntags: [a]\ncolour: green\n---\n\nNew\n');
    expect(writeQuickNote('---\r\ntags: [a]\r\n---\r\nText', { colour: 'green', body: 'New' })).toBe('---\ntags: [a]\ncolor: green\n---\n\nNew\n');
  });

  it('is grey without a colour that OneMark knows', () => {
    for (const source of ['Text', '---\ncolor: "#ff0000"\n---\nText', '---\ntitle: x\n---\nText', 'color: blue\n\nText']) {
      expect(readQuickNote(source).colour).toBe('grey');
    }
    expect(readQuickNote('color: blue\n\nText').body).toBe('color: blue\n\nText');
  });

  it('keeps a line in the text that looks like front matter', () => {
    const body = '---\ncolor: red\n---\nnot front matter\n';
    expect(readQuickNote(writeQuickNote('', { colour: 'pink', body }))).toEqual({ colour: 'pink', body });
  });
});

describe('the name of a quick note', () => {
  const when = new Date(2026, 11, 31, 9, 5);
  it.each([
    ['- [ ] Call **Mona** / today?', 'Call Mona today'],
    ['# Trip: Aswan\nmore', 'Trip Aswan'],
    ['\n\n  \n', 'Note 2026-12-31 09.05'],
    ['../../etc', 'etc'],
    ['مرحبا بالعالم', 'مرحبا بالعالم'],
  ])('%j', (body, name) => {
    expect(quickNoteName(body, when)).toBe(name);
  });
  it('is short, and never ends in the middle of an emoji', () => {
    expect(quickNoteName('😀'.repeat(60), when)).toBe('😀'.repeat(40));
  });
});

describe('links from outside', () => {
  it('reads each action', () => {
    expect(readAppLink('onemark://quick-note?text=Buy%20milk&color=blue')).toEqual({ do: 'quick-note', text: 'Buy milk', colour: 'blue' });
    expect(readAppLink('onemark:daily')).toEqual({ do: 'daily' });
    expect(readAppLink('ONEMARK://New/')).toEqual({ do: 'new' });
    expect(readAppLink('onemark://open?note=docs/a%20b.md')).toEqual({ do: 'open', path: 'docs/a b.md' });
    expect(readPageLink('?do=quick-note&text=a%0D%0Ab')).toEqual({ do: 'quick-note', text: 'a\nb' });
  });

  it('refuses what it does not know', () => {
    for (const url of ['https://daily', 'onemark://delete?note=a.md', 'onemark://', 'onemark://open', 'javascript:alert(1)', 'xonemark://daily']) {
      expect(readAppLink(url)).toBeUndefined();
    }
    expect(readPageLink('?library=x')).toBeUndefined();
  });

  it('cuts a very long text, and drops control signs and wrong colours', () => {
    const link = readAppLink(`onemark://quick-note?color=red&text=%00%1Ba%09${'b'.repeat(30_000)}`);
    expect(link).toMatchObject({ do: 'quick-note' });
    expect(link).not.toHaveProperty('colour');
    expect((link as { text: string }).text).toHaveLength(20_000);
    expect((link as { text: string }).text.startsWith('a\tbbb')).toBe(true);
  });
});
