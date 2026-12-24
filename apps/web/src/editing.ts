/**
 * Writing accessibility (onemark-76u.8): find/replace, spellcheck,
 * RTL/bidi.
 *
 * - Spellcheck and base direction are content attributes on the editor's
 *   content element: the browser's own spellchecker underlines typos, and
 *   `dir=auto` lets each line's first strong character pick the paragraph
 *   direction, so Arabic lines read right-to-left and Latin lines stay
 *   left-to-right. CodeMirror 6 handles bidirectional cursor motion inside
 *   a line; embedded opposite-direction runs (an English word inside an
 *   Arabic sentence) are kept in order by the browser's bidi isolation.
 * - Find/replace is the stock `@codemirror/search` panel. The module — and
 *   the `search()` state extension its panel commands need — load lazily on
 *   the first Mod-F through a compartment, so the Viewer entry never pays
 *   for them (bundle gate). Escape closes the panel once the module is
 *   present.
 * - The preview hydrates `dir=auto` onto block elements after render. This
 *   is an app-level hydration step on the rendered DOM — the renderer's
 *   output stays byte-exact for the fidelity gates.
 *
 * IME composition is covered by the Live view hardening (onemark-76u.10,
 * tests in live-view.test.ts and the spike's Chromium/WebKit flows): the
 * decoration rebuild runs during composition, so typing Japanese or Korean
 * never corrupts the document.
 */

import { Compartment, StateEffect, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';

import { pasteInto, type AssetSink } from './assets.js';

/** Opens the search panel, as Mod-F does. */
export const openFind = StateEffect.define<null>();

/** The first image file in a clipboard/DataTransfer, if any. */
function firstImageFile(items: DataTransferItemList | undefined): { file: File; mime: string } | null {
  if (!items) return null;
  for (const item of items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) return { file, mime: file.type };
    }
  }
  return null;
}

/** Block elements the preview hydration stamps with `dir=auto`. */
const PREVIEW_BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,td,th,dd,dt,figcaption,blockquote,pre';

/** Spellcheck + `dir=auto` on the editor content element. */
export function writingA11y(): Extension {
  return EditorView.contentAttributes.of({ spellcheck: 'true', dir: 'auto' });
}

/**
 * The editing-features extension set, per workspace.
 *
 * Each call returns its own compartment and closure, so two workspaces in
 * one process load the search module independently and never share editor
 * state.
 */
export function editingExtensions(assets?: AssetSink): Extension[] {
  const searchCompartment = new Compartment();
  const blocksCompartment = new Compartment();
  let search: typeof import('@codemirror/search') | undefined;
  let blocks: typeof import('./slash.js') | undefined;
  function openPanel(view: EditorView): boolean {
    if (search) {
      if (!search.searchPanelOpen(view.state)) search.openSearchPanel(view);
      return true;
    }
    void import('@codemirror/search').then((m) => {
      search = m;
      // The panel commands need the search state extension in place.
      view.dispatch({ effects: searchCompartment.reconfigure(m.search()) });
      m.openSearchPanel(view);
    });
    return true;
  }
  return [
    EditorView.updateListener.of(({ transactions, view }) => {
      const isAsked = transactions.some((tr) => tr.effects.some((effect) => effect.is(openFind)));
      // Not inside the update that asks for it.
      if (isAsked) queueMicrotask(() => openPanel(view));
    }),
    writingA11y(),
    searchCompartment.of([]),
    blocksCompartment.of([]),
    // Smart paste/drop (onemark-76u.7): images go to the asset sink as
    // relative links, text/html is converted to markdown, plain text falls
    // through to the editor's default path.
    EditorView.domEventHandlers({
      paste(event, view) {
        const data = event.clipboardData;
        if (!data) return false;
        const image = firstImageFile(data.items);
        if (image) {
          event.preventDefault();
          void image.file.arrayBuffer().then((buf) =>
            pasteInto(view, { image: { mime: image.mime, bytes: new Uint8Array(buf) } }, assets),
          );
          return true;
        }
        // GitHub's rule: a URL pasted over selected text becomes its link.
        const { from, to } = view.state.selection.main;
        const url = data.getData('text/plain').trim();
        if (from !== to && /^https?:\/\/\S+$/.test(url)) {
          event.preventDefault();
          const insert = `[${view.state.sliceDoc(from, to)}](${url})`;
          view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
          return true;
        }
        const html = data.getData('text/html');
        if (html) {
          event.preventDefault();
          void pasteInto(view, { html }, assets);
          return true;
        }
        return false;
      },
      drop(event, view) {
        const data = event.dataTransfer;
        const image = data ? firstImageFile(data.items) : null;
        if (!image) return false;
        event.preventDefault();
        void image.file.arrayBuffer().then((buf) =>
          pasteInto(view, { image: { mime: image.mime, bytes: new Uint8Array(buf) } }, assets),
        );
        return true;
      },
    }),
    keymap.of([
      {
        key: 'Mod-f',
        run: openPanel,
      },
      {
        key: 'Escape',
        run(view) {
          if (!search || !search.searchPanelOpen(view.state)) return false;
          search.closeSearchPanel(view);
          return true;
        },
      },
    ]),
    // The slash menu trigger (onemark-76u.6): typing "/" as the first thing
    // on a line loads the menu module through a compartment, then opens it
    // for that "/". The module itself is not in the Viewer entry.
    EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      const head = u.state.selection.main.head;
      const ch = u.state.sliceDoc(Math.max(0, head - 1), head);
      if (ch !== '/') return;
      const line = u.state.doc.lineAt(head);
      if (!/^\s*\/$/.test(line.text.slice(0, head - line.from))) return;
      if (blocks) {
        blocks.openAtCursor(u.view);
        return;
      }
      void import('./slash.js').then((m) => {
        blocks = m;
        u.view.dispatch({ effects: blocksCompartment.reconfigure(m.slashFeature()) });
        m.openAtCursor(u.view);
      });
    }),
  ];
}

/**
 * Stamp `dir=auto` on the preview's block elements. `auto` resolves per
 * element from its first strong character: Arabic paragraphs become RTL,
 * Latin ones stay LTR, and mixed documents render each block correctly.
 */
export function hydrateDirection(root: ParentNode): void {
  for (const el of root.querySelectorAll(PREVIEW_BLOCKS)) {
    if (!el.hasAttribute('dir')) el.setAttribute('dir', 'auto');
  }
}
