// @vitest-environment jsdom
/**
 * Perf ladder rung 4 (onemark-7et.2, ADR-0019 ladder item 4): above the
 * ~200 KB preview threshold the workspace mounts a *window* of the document's
 * top-level blocks and mounts/unmounts the rest as they approach or leave the
 * viewport. `previewHtml()` keeps returning the full document regardless —
 * export and the integration contract read the document, not the DOM subset.
 *
 * jsdom has no IntersectionObserver, so these install a stub whose entries
 * the test controls. The DOM-mount savings are structural (fewer live
 * subtrees); the timing claim is measured separately (ADR-0029).
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadNodeEngine } from '@onemark/engine/node';
import { type MarkdownEngine } from '@onemark/engine';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';

import { createWorkspace, type Workspace } from '../src/workspace.js';

let engine: MarkdownEngine;
let highlighter: SyntaxHighlighter;

beforeAll(async () => {
  engine = await loadNodeEngine();
  highlighter = await createSyntaxHighlighter();
});

/**
 * A document of many blocks. The threshold is injected (see makeWorkspace),
 * so these tests exercise the virtualisation path at a few KB instead of
 * dragging a 200 KB document through jsdom — the code path is identical,
 * only the byte counts shrink.
 */
function bigDocument(): string {
  const section = [
    '## Section heading',
    '',
    'Paragraph with **bold**, *italic*, a [link](https://example.com/x) and a table below.',
    '',
    '| col a | col b |\n|---|---|\n| 1 | 2 |',
    '',
    '> A quote to give the block some height.',
    '',
  ].join('\n');
  let doc = '# Synthetic document\n\n';
  while (doc.length < 4_000) doc += section;
  return doc;
}

interface FakeEntry {
  target: Element;
  isIntersecting: boolean;
}

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observed: Element[] = [];
  disconnected = false;
  constructor(
    private readonly callback: (entries: FakeEntry[]) => void,
    public readonly options?: Record<string, unknown>,
  ) {
    FakeIntersectionObserver.instances.push(this);
  }
  observe(el: Element): void {
    this.observed.push(el);
  }
  unobserve(el: Element): void {
    const i = this.observed.indexOf(el);
    if (i >= 0) this.observed.splice(i, 1);
  }
  disconnect(): void {
    this.disconnected = true;
  }
  /** The test drives the callback directly. */
  see(entries: FakeEntry[]): void {
    this.callback(entries);
  }
}

function makeWorkspace(): Workspace {
  document.body.replaceChildren();
  const container = document.createElement('div');
  document.body.append(container);
  return createWorkspace({
    engine,
    container,
    highlighter,
    debounceMs: 0,
    // Tests exercise the path, not the byte count: 2 KB threshold, ~4 KB doc.
    virtualiseThresholdBytes: 2_000,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeIntersectionObserver.instances = [];
});

describe('preview virtualisation above the threshold', () => {
  it('mounts a window of blocks, not the whole document, while previewHtml() stays whole', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const ws = makeWorkspace();
    ws.setDocumentText(bigDocument());
    await new Promise((r) => setTimeout(r, 50));

    const pane = document.querySelector<HTMLElement>('.onemark-preview-pane')!;
    const placeholders = pane.querySelectorAll<HTMLElement>('[data-onemark-block]');
    const mounted = pane.querySelectorAll('[data-onemark-block][data-onemark-mounted]');
    expect(placeholders.length).toBeGreaterThan(10);
    expect(mounted.length).toBeGreaterThan(0);
    expect(mounted.length).toBeLessThan(placeholders.length);
    // The document contract stays whole: export and tests read this.
    expect(ws.previewHtml()).toContain('Synthetic document');
    expect(ws.previewHtml()).toContain('Section heading');
    ws.destroy();
  });

  it('mounts a block when it approaches the viewport', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const ws = makeWorkspace();
    ws.setDocumentText(bigDocument());
    await new Promise((r) => setTimeout(r, 50));

    const io = FakeIntersectionObserver.instances.at(-1)!;
    const pane = document.querySelector<HTMLElement>('.onemark-preview-pane')!;
    const last = pane.querySelectorAll<HTMLElement>('[data-onemark-block]');
    const tail = last[last.length - 1]!;
    expect(tail.hasAttribute('data-onemark-mounted')).toBe(false);
    io.see([{ target: tail, isIntersecting: true }]);
    expect(tail.hasAttribute('data-onemark-mounted')).toBe(true);
    // Units are top-level blocks; the document's last one is the final quote.
    expect(tail.innerHTML).toContain('A quote to give the block some height.');
    ws.destroy();
  });

  it('disconnects the observer on destroy', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const ws = makeWorkspace();
    ws.setDocumentText(bigDocument());
    await new Promise((r) => setTimeout(r, 50));
    ws.destroy();
    expect(FakeIntersectionObserver.instances.every((io) => io.disconnected)).toBe(true);
  });

  it('exportHtml serves the whole document while the preview virtualises', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const ws = makeWorkspace();
    ws.setDocumentText(`${bigDocument()}\n\n## Tail marker beyond the window\n`);
    await new Promise((r) => setTimeout(r, 50));
    // The tail block sits beyond the mounted window (the earlier test proves
    // the window is partial), so the export must read previewHtml(), which
    // keeps the whole document, and not the pane's DOM subset.
    const html = await ws.exportHtml();
    expect(html).toContain('Tail marker beyond the window');
    ws.destroy();
  });

  it('mounts everything when no IntersectionObserver exists (fallback)', async () => {
    const ws = makeWorkspace();
    ws.setDocumentText(bigDocument());
    await new Promise((r) => setTimeout(r, 50));
    const pane = document.querySelector<HTMLElement>('.onemark-preview-pane')!;
    expect(pane.innerHTML).toContain('Section heading');
    expect(pane.querySelectorAll('[data-onemark-block]').length).toBe(0);
    expect(ws.previewHtml()).toBe(pane.innerHTML);
    ws.destroy();
  });
});
