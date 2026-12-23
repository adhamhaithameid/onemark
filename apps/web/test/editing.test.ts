// @vitest-environment jsdom
/**
 * onemark-76u.8 — writing accessibility: find/replace, spellcheck, IME,
 * RTL/bidi. Acceptance from the bead: RTL (e.g. Arabic) must not break the
 * editor or the preview. IME in the Live view is already covered by the
 * composition tests in live-view.test.ts (onemark-76u.10 hardening).
 *
 * Find/replace uses the stock @codemirror/search panel, lazily imported so
 * the Viewer entry does not pay for it (bundle gate). The tests drive the
 * workspace seam: options on, real keyboard event, real panel DOM.
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { loadNodeEngine } from '@onemark/engine/node';
import { type MarkdownEngine } from '@onemark/engine';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';

import { createWorkspace, type Workspace } from '../src/workspace.js';
import { hydrateDirection } from '../src/editing.js';

let engine: MarkdownEngine | undefined;
let highlighter: SyntaxHighlighter;

function makeWorkspace(options?: { editing?: boolean }): Workspace {
  if (!engine) throw new Error('engine not loaded');
  document.body.replaceChildren();
  const container = document.createElement('div');
  document.body.append(container);
  return createWorkspace({
    engine,
    container,
    highlighter,
    debounceMs: 0,
    ...(options?.editing ? { editing: options.editing } : {}),
  });
}

beforeAll(async () => {
  engine = await loadNodeEngine();
  highlighter = await createSyntaxHighlighter();
});

describe('spellcheck and direction attributes (onemark-76u.8)', () => {
  it('marks the editor content spellcheck-enabled and direction-auto when editing features are on', () => {
    const ws = makeWorkspace({ editing: true });
    const content = ws.editor().contentDOM;
    expect(content.getAttribute('spellcheck')).toBe('true');
    expect(content.getAttribute('dir')).toBe('auto');
    ws.destroy();
  });

  it('leaves the attributes off when editing features are off', () => {
    const ws = makeWorkspace();
    const content = ws.editor().contentDOM;
    // CodeMirror defaults spellcheck to "false"; our extension flips it to "true".
    expect(content.getAttribute('spellcheck')).not.toBe('true');
    expect(content.getAttribute('dir')).toBeNull();
    ws.destroy();
  });
});

describe('find and replace (onemark-76u.8)', () => {
  /** The platform-correct "Mod" modifier, the way CM's keymap resolves it. */
  const modKey = /mac/i.test(navigator.platform) ? 'metaKey' : 'ctrlKey';

  it('opens the search panel on Mod-f and closes it on Escape, document untouched', async () => {
    const ws = makeWorkspace({ editing: true });
    ws.setDocumentText('alpha beta gamma\n');
    const content = ws.editor().contentDOM;
    content.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', [modKey]: true, bubbles: true, cancelable: true }),
    );
    // The panel loads lazily.
    await vi.waitFor(() => {
      expect(ws.editor().dom.querySelector('.cm-panel.cm-search')).toBeTruthy();
    }, 15_000);
    const before = ws.editor().state.doc.toString();
    content.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => {
      expect(ws.editor().dom.querySelector('.cm-panel.cm-search')).toBeFalsy();
    });
    expect(ws.editor().state.doc.toString()).toBe(before);
    ws.destroy();
  });

  it('replaces an occurrence through the search seam', async () => {
    const ws = makeWorkspace({ editing: true });
    ws.setDocumentText('alpha beta gamma\n');
    ws.editor().dispatch({ selection: EditorSelection.cursor(0) });
    const content = ws.editor().contentDOM;
    content.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', [modKey]: true, bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => {
      expect(ws.editor().dom.querySelector('.cm-panel.cm-search')).toBeTruthy();
    }, 15_000);
    // Drive the panel's own state seam (what its input handlers set).
    const { setSearchQuery, replaceNext, findNext } = await import('@codemirror/search');
    const { SearchQuery } = await import('@codemirror/search');
    ws.editor().dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({ search: 'beta', replace: 'BETA' }),
      ),
    });
    findNext(ws.editor()); // the panel selects the first match...
    replaceNext(ws.editor()); // ...and replace replaces the selected match
    expect(ws.editor().state.doc.toString()).toBe('alpha BETA gamma\n');
    ws.destroy();
  });
});

describe('RTL / bidi (onemark-76u.8)', () => {
  it('an Arabic paragraph keeps its text exact and hydrates dir=auto in the preview', async () => {
    const ws = makeWorkspace({ editing: true });
    ws.setDocumentText('مرحبا بالعالم\n');
    await new Promise((r) => setTimeout(r, 20));
    const p = document.querySelector('.onemark-preview-pane p');
    expect(p).toBeTruthy();
    expect(p!.getAttribute('dir')).toBe('auto');
    expect(p!.textContent).toBe('مرحبا بالعالم');
    // The editor document is byte-exact through the whole path.
    expect(ws.editor().state.doc.toString()).toBe('مرحبا بالعالم\n');
    ws.destroy();
  });

  it('a Latin paragraph is also dir=auto and resolves left-to-right', () => {
    document.body.replaceChildren();
    const root = document.createElement('div');
    root.innerHTML = '<p>hello world</p><p>مرحبا</p>';
    hydrateDirection(root);
    const [a, b] = [...root.querySelectorAll('p')];
    expect(a!.getAttribute('dir')).toBe('auto');
    expect(b!.getAttribute('dir')).toBe('auto');
  });

  it('hydrateDirection leaves non-block elements alone', () => {
    document.body.replaceChildren();
    const root = document.createElement('div');
    root.innerHTML = '<span>inline stays</span><strong>also</strong>';
    hydrateDirection(root);
    expect(root.querySelector('span')!.getAttribute('dir')).toBeNull();
  });
});
