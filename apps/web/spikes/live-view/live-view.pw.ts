/**
 * Live view spike hardening flows (onemark-76u.10). Drives the spike demo
 * page (spikes/live-view/index.html) on Chromium and WebKit:
 *
 *   - caret movement across hidden markers (EditorView.atomicRanges)
 *   - double-click selection beside a hidden element
 *   - typing adjacent to hidden markers
 *   - IME composition next to / inside / across hidden markers, including a
 *     selection jump mid-composition (the scenario that crashed the earlier
 *     postpone-during-composition design; see liveView.ts)
 *
 * Run from apps/web:
 *   node_modules/.bin/playwright test -c spikes/live-view/playwright.spike.config.ts
 *
 * The exact visible-text assertion (expectedVisible) is computed in Node from
 * buildLiveDecorations + atomicRangesOf, so any decoration/view divergence —
 * including the composition-redraw corruption class — fails the test.
 */
import { expect, test, type Page } from '@playwright/test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';

import { atomicRangesOf, buildLiveDecorations } from './liveView.js';

const DEMO_PATH = '/spikes/live-view/index.html';

// Mirror of DOC in demo.ts. Kept local so Node can compute expectations; a
// sanity test asserts the two stay identical.
const DOC = `---
title: Spike
---

# Live view spike

Plain text with **bold**, *italic*, \`inline code\`, ~~strike~~ and a [link](https://example.com).

## Reference links

See [the spec][gfm] but not [WIP] (no definition, raw markers stay).

> A quote with **bold** inside

- [x] task done
- [ ] task open

[gfm]: https://github.github.com/gfm/
`;

/** Visible text the demo view must render: doc minus hidden-marker ranges. */
function expectedVisible(docText: string, cursor: number): string {
  const state = EditorState.create({
    doc: docText,
    extensions: [markdown({ base: markdownLanguage })],
    selection: EditorSelection.cursor(cursor),
  });
  const atomic = atomicRangesOf(buildLiveDecorations(state, [{ from: 0, to: state.doc.length }], 'element'));
  let out = '';
  let pos = 0;
  const it = atomic.iter();
  while (it.value) {
    out += docText.slice(pos, it.from);
    pos = it.to;
    it.next();
  }
  return out + docText.slice(pos);
}

const SETTLE = 180; // ms; lets CodeMirror flush reads, redraws and composition ends

// CodeMirror renders each line as its own block element, so textContent has
// no newline characters; expectations must be flattened the same way.
const flat = (s: string) => s.replace(/\n/g, '');

/** Viewport rect of the first character of the first visible "bold" run. */
function evalBoldCharRect(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const walker = document.createTreeWalker(document.querySelector('#ed .cm-content')!, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const t = walker.currentNode as Text;
      const i = t.nodeValue!.indexOf('bold');
      if (i >= 0) {
        const r = document.createRange();
        r.setStart(t, i);
        r.setEnd(t, i + 1);
        const rect = r.getBoundingClientRect();
        return { x: rect.left, y: rect.top + rect.height / 2 };
      }
    }
    throw new Error('no visible "bold" text found');
  });
}

test.describe('live view spike hardening (onemark-76u.10)', () => {
  let page: Page;
  let pageErrors: string[];

  test.beforeEach(async ({ browser }) => {
    page = await browser.newPage();
    pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(`${e.name}: ${e.message}`));
    await page.goto(DEMO_PATH);
    await page.waitForSelector('#ed .cm-content');
    // Record composition-related events per engine; the log doubles as the
    // Chromium-vs-WebKit behaviour documentation.
    await page.evaluate(() => {
      const log: string[] = [];
      (window as unknown as { __evts: string[] }).__evts = log;
      const dom = document.querySelector('#ed .cm-content')!;
      for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input']) {
        dom.addEventListener(type, (e) => {
          const ie = e as InputEvent;
          log.push(type + (ie.inputType ? `(${ie.inputType})` : ''));
        });
      }
    });
  });

  test.afterEach(async () => {
    await page.close();
  });

  const viewDoc = () => page.evaluate(() => (window as unknown as { view: { state: { doc: { toString(): string } } } }).view.state.doc.toString());
  const viewVisible = () => page.evaluate(() => (window as unknown as { view: { contentDOM: { textContent: string } } }).view.contentDOM.textContent);
  const viewHead = () => page.evaluate(() => (window as unknown as { view: { state: { selection: { main: { head: number } } } } }).view.state.selection.main.head);
  const setHead = (pos: number) =>
    page.evaluate((p) => {
      (window as unknown as { view: { dispatch(t: unknown): void; focus(): void } }).view.dispatch({ selection: { anchor: p } });
      (window as unknown as { view: { focus(): void } }).view.focus();
    }, pos);
  const events = () => page.evaluate(() => (window as unknown as { __evts: string[] }).__evts);
  const expectNoErrors = () => {
    expect(pageErrors, 'uncaught page errors').toEqual([]);
  };

  test('demo document matches the spec copy', async () => {
    expect(await viewDoc()).toBe(DOC);
    expectNoErrors();
  });

  test('caret moves across hidden markers and never stops inside invisible text', async () => {
    const b = DOC.indexOf('bold');
    // Walk in from the right. The element reveals when the caret reaches its
    // end boundary (reveal-on-touch), so the walk continues through the now
    // RAW markers — every stop is on visible text, never invisible text.
    await setHead(b + 7);
    const walk: number[] = [await viewHead()];
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(SETTLE);
      walk.push(await viewHead());
    }
    expect(walk).toEqual([b + 7, b + 6, b + 5, b + 4, b + 3, b + 2]);
    // Walk in from the left, same property.
    await setHead(b - 4);
    const walk2: number[] = [await viewHead()];
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(SETTLE);
      walk2.push(await viewHead());
    }
    expect(walk2).toEqual([b - 4, b - 3, b - 2, b - 1, b]);
    expectNoErrors();
  });

  test('clicking beside a hidden marker lands on a visible boundary, never inside it', async () => {
    const b = DOC.indexOf('bold');
    for (const dx of [-3, -2, -1, 0]) {
      await setHead(0); // caret far away: the element's markers are hidden
      await page.waitForTimeout(SETTLE);
      const rect = await evalBoldCharRect(page);
      await page.mouse.click(rect.x + dx, rect.y);
      await page.waitForTimeout(SETTLE);
      // Pixels over the zero-width hidden "**" clamp to its left edge (b - 2);
      // pixels on the glyph land on "b" (b). Never b - 1, which is inside the
      // invisible "**": EditorView.atomicRanges clamps pointer selections
      // (skipAtomsForSelection in @codemirror/view).
      expect(await viewHead(), `click dx=${dx}`).toBe(b - 2);
    }
    for (const dx of [1, 2]) {
      await setHead(0);
      await page.waitForTimeout(SETTLE);
      const rect = await evalBoldCharRect(page);
      await page.mouse.click(rect.x + dx, rect.y);
      await page.waitForTimeout(SETTLE);
      expect(await viewHead(), `click dx=${dx}`).toBe(b);
    }
    expectNoErrors();
  });

  test('double-click beside a hidden element selects only visible word text', async () => {
    // Visible index: the DOM holds the doc minus hidden markers, so walk the
    // concatenated text-node content, not the raw doc.
    const andVisible = flat(expectedVisible(DOC, 0)).indexOf('and');
    const andRaw = DOC.indexOf(' and a ') + 1;
    const rect = await page.evaluate((idx) => {
      const walker = document.createTreeWalker(document.querySelector('#ed .cm-content')!, NodeFilter.SHOW_TEXT);
      let acc = 0;
      let node: Text | null = null;
      let offset = 0;
      while (walker.nextNode()) {
        const t = walker.currentNode as Text;
        const len = t.nodeValue!.length;
        if (acc + len > idx) {
          node = t;
          offset = idx - acc;
          break;
        }
        acc += len;
      }
      const range = document.createRange();
      range.setStart(node!, offset);
      range.setEnd(node!, offset + 3); // the word "and"
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, andVisible);
    await page.mouse.dblclick(rect.x, rect.y);
    await page.waitForTimeout(SETTLE);
    const sel = await page.evaluate(() => {
      const v = (window as unknown as { view: { state: { selection: { main: { anchor: number; head: number } } } } }).view;
      const m = v.state.selection.main;
      return { from: Math.min(m.anchor, m.head), to: Math.max(m.anchor, m.head) };
    });
    expect(sel.from).toBe(andRaw);
    expect(sel.to).toBe(andRaw + 3);
    // No marker characters: the selection stays inside the visible word.
    expect(DOC.slice(sel.from, sel.to)).toBe('and');
    expectNoErrors();
  });

  test('typing adjacent to hidden markers keeps document and view exact', async () => {
    const b = DOC.indexOf('bold');
    await setHead(b - 3);
    await page.keyboard.type('X');
    await page.waitForTimeout(SETTLE);
    const docNow = await viewDoc();
    expect(docNow).toBe(DOC.slice(0, b - 3) + 'X' + DOC.slice(b - 3));
    const head = await viewHead();
    expect(flat(await viewVisible())).toBe(flat(expectedVisible(docNow, head)));
    expectNoErrors();
  });

  test('composition next to a hidden marker commits cleanly', async ({ browserName }) => {
    const b = DOC.indexOf('bold');
    await setHead(b - 3); // right before the hidden leading "**"
    await page.evaluate(() => {
      const dom = document.querySelector('#ed .cm-content')!;
      const sel = window.getSelection()!;
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const off = range.startOffset;
      dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      if (node instanceof Text) node.insertData(off, 'ました');
      else node.insertBefore(document.createTextNode('ました'), node.childNodes[off] || null);
      dom.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'ました', bubbles: true }));
    });
    await page.waitForTimeout(SETTLE);
    await page.evaluate(() => {
      document.querySelector('#ed .cm-content')!.dispatchEvent(new CompositionEvent('compositionend', { data: 'ました', bubbles: true }));
    });
    await page.waitForTimeout(SETTLE);
    const docNow = await viewDoc();
    expect(docNow).toContain('ました'); // committed into the document
    const head = await viewHead();
    expect(flat(await viewVisible())).toBe(flat(expectedVisible(docNow, head)));
    expectNoErrors();
    // Both engines see a full composition event sequence; ordering nuances are
    // engine-internal. Log kept for the report.
    expect((await events()).some((e) => e.startsWith('compositionstart'))).toBe(true);
    expect(browserName).toMatch(/chromium|webkit/);
  });

  test('composition inside the element reveals nothing corrupt; markers re-hide on collapse', async () => {
    const b = DOC.indexOf('bold');
    await setHead(b + 2); // inside "bold": markers revealed
    await page.evaluate(() => {
      const dom = document.querySelector('#ed .cm-content')!;
      const sel = window.getSelection()!;
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const off = range.startOffset;
      dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      if (node instanceof Text) node.insertData(off, 'です');
      else node.insertBefore(document.createTextNode('です'), node.childNodes[off] || null);
      dom.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'です', bubbles: true }));
    });
    await page.waitForTimeout(SETTLE);
    await page.evaluate(() => {
      document.querySelector('#ed .cm-content')!.dispatchEvent(new CompositionEvent('compositionend', { data: 'です', bubbles: true }));
    });
    await page.waitForTimeout(SETTLE);
    expect(await viewDoc()).toContain('boですld');
    // Move the caret far away: every element's markers hide again and the view
    // must match the Node-side expectation exactly.
    await setHead(0);
    await page.waitForTimeout(SETTLE);
    expect(flat(await viewVisible())).toBe(flat(expectedVisible(await viewDoc(), 0)));
    expectNoErrors();
  });

  test('composition that itself contains markdown markers stays exact', async () => {
    const andIdx = DOC.indexOf(' and a ');
    await setHead(andIdx + 7); // after "and a ", in plain text
    await page.evaluate(() => {
      const dom = document.querySelector('#ed .cm-content')!;
      const sel = window.getSelection()!;
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const off = range.startOffset;
      dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      if (node instanceof Text) node.insertData(off, '**x**');
      else node.insertBefore(document.createTextNode('**x**'), node.childNodes[off] || null);
      dom.dispatchEvent(new CompositionEvent('compositionupdate', { data: '**x**', bubbles: true }));
    });
    await page.waitForTimeout(SETTLE);
    await page.evaluate(() => {
      document.querySelector('#ed .cm-content')!.dispatchEvent(new CompositionEvent('compositionend', { data: '**x**', bubbles: true }));
    });
    await page.waitForTimeout(SETTLE);
    const docNow = await viewDoc();
    expect(docNow).toContain('**x**');
    const head = await viewHead();
    expect(flat(await viewVisible())).toBe(flat(expectedVisible(docNow, head)));
    // Collapse the caret far away: the new element's markers hide; view exact.
    await setHead(0);
    await page.waitForTimeout(SETTLE);
    expect(flat(await viewVisible())).toBe(flat(expectedVisible(await viewDoc(), 0)));
    expectNoErrors();
  });

  test('selection jump mid-composition does not corrupt the view', async () => {
    const b = DOC.indexOf('bold');
    await setHead(b + 2);
    await page.evaluate(() => {
      const dom = document.querySelector('#ed .cm-content')!;
      const sel = window.getSelection()!;
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const off = range.startOffset;
      dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      if (node instanceof Text) node.insertData(off, 'てすと');
      else node.insertBefore(document.createTextNode('てすと'), node.childNodes[off] || null);
      dom.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'てすと', bubbles: true }));
    });
    await page.waitForTimeout(SETTLE);
    await setHead(0); // click far away mid-composition
    await page.waitForTimeout(SETTLE);
    await page.evaluate(() => {
      document.querySelector('#ed .cm-content')!.dispatchEvent(new CompositionEvent('compositionend', { data: 'てすと', bubbles: true }));
    });
    await page.waitForTimeout(SETTLE);
    await setHead(0);
    await page.waitForTimeout(SETTLE);
    const docNow = await viewDoc();
    expect(docNow).toContain('boてすとld');
    expect(flat(await viewVisible())).toBe(flat(expectedVisible(docNow, 0)));
    expectNoErrors();
  });

  test('keyboard.insertText (IME commit path) next to hidden markers', async ({ browserName }) => {
    const b = DOC.indexOf('bold');
    await setHead(b - 3);
    await page.keyboard.insertText('カタカナ');
    await page.waitForTimeout(SETTLE);
    const docNow = await viewDoc();
    expect(docNow).toContain('カタカナ');
    const head = await viewHead();
    expect(flat(await viewVisible())).toBe(flat(expectedVisible(docNow, head)));
    expectNoErrors();
    // Engine difference (documented): Chromium drives insertText through
    // CDP Input.insertText, WebKit through its own input path; both land the
    // text in the document. The event log shows which composition events
    // (if any) each engine synthesises — see the report.
    const evts = await events();
    expect(evts.length, `events on ${browserName}: ${evts.join(',')}`).toBeGreaterThan(0);
  });
});
