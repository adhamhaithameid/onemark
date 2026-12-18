// @vitest-environment jsdom
/**
 * onemark-76u.7 — paste/drop images into an assets folder; HTML-to-markdown
 * paste. Acceptance: relative links, deterministic file names, no network;
 * a pasted image renders in Read mode (and in GitHub after push — needs the
 * desktop folder flow, unverified here).
 *
 * Tests drive the pure seams: the converter, the deterministic naming, the
 * memory asset sink, and the paste dispatcher. The OPFS sink is typed but
 * not exercised in jsdom (no OPFS); the event wiring is thin and covered by
 * tsc + manual verification.
 */

import { describe, expect, it } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import { MemoryAssetSink, assetFileName, htmlToMarkdown, pasteInto } from '../src/assets.js';

function makeView(doc: string, anchor: number): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({ parent, doc });
  view.dispatch({ selection: EditorSelection.cursor(anchor) });
  return view;
}

describe('deterministic asset names (onemark-76u.7)', () => {
  it('derives the name from the timestamp and mime, no randomness', () => {
    const when = new Date('2026-11-19T14:30:05');
    expect(assetFileName('image/png', when)).toBe('assets/20261119-143005-pasted.png');
    expect(assetFileName('image/jpeg', when)).toBe('assets/20261119-143005-pasted.jpeg');
    expect(assetFileName('image/png', when, 'shot')).toBe('assets/20261119-143005-shot.png');
  });

  it('is stable: same inputs, same name', () => {
    const when = new Date('2026-11-19T00:00:00');
    expect(assetFileName('image/webp', when)).toBe(assetFileName('image/webp', when));
  });

  it('an unknown mime falls back to .bin (never guesses wrong)', () => {
    expect(assetFileName('image/x-weird', new Date('2026-11-19T00:00:00'))).toBe(
      'assets/20261119-000000-pasted.bin',
    );
  });
});

describe('HTML to markdown paste (onemark-76u.7)', () => {
  it('converts emphasis, links and lists; no network, no scripts', () => {
    const md = htmlToMarkdown('<p>see <strong>this</strong> and <em>that</em></p>');
    expect(md).toContain('**this**');
    expect(md).toContain('*that*');
    expect(md).not.toContain('<');
  });

  it('keeps links and drops scripts and event handlers', () => {
    const md = htmlToMarkdown(
      '<p><a href="https://example.test/x">doc</a></p><script>alert(1)</script>',
    );
    expect(md).toContain('[doc](https://example.test/x)');
    expect(md.toLowerCase()).not.toContain('alert');
    expect(md.toLowerCase()).not.toContain('<script');
  });

  it('plain text without markup passes through as markdown text', () => {
    expect(htmlToMarkdown('already plain')).toBe('already plain');
  });
});

describe('asset sink (onemark-76u.7)', () => {
  it('MemoryAssetSink stores bytes and returns the relative path', async () => {
    const sink = new MemoryAssetSink();
    const path = await sink.put(assetFileName('image/png', new Date('2026-11-19T14:30:05')), new Uint8Array([1, 2, 3]));
    expect(path).toBe('assets/20261119-143005-pasted.png');
    const got = await sink.read('assets/20261119-143005-pasted.png');
    expect([...(got ?? [])]).toEqual([1, 2, 3]);
  });
});

describe('paste dispatcher (onemark-76u.7)', () => {
  it('an image is written to the sink and inserted as a relative link', async () => {
    const sink = new MemoryAssetSink();
    const view = makeView('before\n', 7);
    const handled = await pasteInto(view, {
      image: { mime: 'image/png', bytes: new Uint8Array([137, 80]) },
      when: new Date('2026-11-19T14:30:05'),
    }, sink);
    expect(handled).toBe(true);
    expect(view.state.doc.toString()).toBe('before\n![pasted](assets/20261119-143005-pasted.png)');
    // The bytes are really in the sink.
    expect(await sink.read('assets/20261119-143005-pasted.png')).toBeTruthy();
  });

  it('an image with no sink is not handled (no broken link in the doc)', async () => {
    const view = makeView('doc\n', 4);
    const handled = await pasteInto(view, {
      image: { mime: 'image/png', bytes: new Uint8Array([1]) },
    });
    expect(handled).toBe(false);
    expect(view.state.doc.toString()).toBe('doc\n');
  });

  it('html clipboard content becomes markdown at the cursor', async () => {
    const view = makeView('a\n', 1); // cursor after the 'a', before the newline
    const handled = await pasteInto(view, { html: '<strong>bold</strong>' });
    expect(handled).toBe(true);
    expect(view.state.doc.toString()).toBe('a**bold**\n');
  });

  it('plain text is left to the editor (returns false)', async () => {
    const view = makeView('a\n', 2);
    const handled = await pasteInto(view, { text: 'plain' });
    expect(handled).toBe(false);
    expect(view.state.doc.toString()).toBe('a\n');
  });
});
