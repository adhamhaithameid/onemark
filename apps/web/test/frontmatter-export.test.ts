// @vitest-environment jsdom
/**
 * onemark-76u.9 — frontmatter panel and HTML/PDF export. The panel edits
 * flat `key: value` pairs inside an existing frontmatter block and never
 * touches the body. Export: standalone HTML (self-contained with the theme
 * CSS inline); PDF is the browser's print of the preview with a print
 * stylesheet — no new heavy dependency (brief rule).
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadNodeEngine } from '@onemark/engine/node';
import { type MarkdownEngine } from '@onemark/engine';
import { createSyntaxHighlighter, type SyntaxHighlighter } from '@onemark/renderer';

import { parseFrontmatter, setFrontmatterValue, buildStandaloneHtml } from '../src/frontmatter.js';
import { createWorkspace, type Workspace } from '../src/workspace.js';

let engine: MarkdownEngine | undefined;
let highlighter: SyntaxHighlighter;

beforeAll(async () => {
  engine = await loadNodeEngine();
  highlighter = await createSyntaxHighlighter();
});

function makeWorkspace(): Workspace {
  if (!engine) throw new Error('engine not loaded');
  document.body.replaceChildren();
  const container = document.createElement('div');
  document.body.append(container);
  return createWorkspace({ engine, container, highlighter, debounceMs: 0, editing: true });
}

describe('frontmatter parsing and rewriting (onemark-76u.9)', () => {
  it('parses flat key/value pairs from the leading block', () => {
    const doc = '---\ntitle: My note\ntags: one, two\n---\n\n# Body stays\n';
    expect(parseFrontmatter(doc)).toEqual([
      { key: 'title', value: 'My note' },
      { key: 'tags', value: 'one, two' },
    ]);
  });

  it('returns null for a document without frontmatter', () => {
    expect(parseFrontmatter('# just a doc\n')).toBeNull();
    expect(parseFrontmatter('---\nunclosed block\n')).toBeNull();
  });

  it('setFrontmatterValue rewrites the existing key line only', () => {
    const doc = '---\ntitle: Old\ntags: x\n---\n\n# Body **stays**\n';
    const next = setFrontmatterValue(doc, 'title', 'New');
    expect(next).toContain('title: New');
    expect(next).toContain('tags: x');
    expect(next).toContain('# Body **stays**');
    expect(next).toBe('---\ntitle: New\ntags: x\n---\n\n# Body **stays**\n');
  });

  it('setFrontmatterValue appends a missing key inside the block', () => {
    const doc = '---\ntitle: A\n---\n\nbody\n';
    const next = setFrontmatterValue(doc, 'tags', 'x, y');
    expect(next).toBe('---\ntitle: A\ntags: x, y\n---\n\nbody\n');
  });

  it('setFrontmatterValue refuses a document without a closed frontmatter block', () => {
    expect(setFrontmatterValue('plain\n', 'title', 'x')).toBeNull();
  });
});

describe('standalone HTML export (onemark-76u.9)', () => {
  it('embeds the rendered body and the stylesheet, escapes nothing twice', () => {
    const html = buildStandaloneHtml('<h1 dir="auto">Hello</h1>', '.markdown-body { color: red }', 'My note');
    expect(html).toContain('<h1 dir="auto">Hello</h1>');
    expect(html).toContain('.markdown-body { color: red }');
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('My note');
  });
});

describe('frontmatter panel in the workspace (onemark-76u.9)', () => {
  it('renders form rows for flat keys and rewrites the document on edit', async () => {
    const ws = makeWorkspace();
    ws.setDocumentText('---\ntitle: My note\n---\n\n# Body\n');
    await new Promise((r) => setTimeout(r, 20));
    const panel = document.querySelector('.onemark-frontmatter') as HTMLElement;
    expect(panel).toBeTruthy();
    const titleInput = panel.querySelector<HTMLInputElement>('input[data-key="title"]');
    expect(titleInput?.value).toBe('My note');
    // Edit through the form: the document line is rewritten.
    titleInput!.value = 'Renamed';
    titleInput!.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ws.editor().state.doc.toString()).toBe('---\ntitle: Renamed\n---\n\n# Body\n');
    // The preview body is untouched.
    expect(ws.previewHtml()).toContain('Body');
    ws.destroy();
  });

  it('no panel for a document without frontmatter', async () => {
    const ws = makeWorkspace();
    ws.setDocumentText('# Plain\n');
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('.onemark-frontmatter')).toBeFalsy();
    ws.destroy();
  });
});

describe('HTML/PDF export seams (onemark-76u.9)', () => {
  it('exportHtml returns a standalone document of the current preview', async () => {
    const ws = makeWorkspace();
    ws.setDocumentText('# Exported\n\nsome **body**\n');
    await new Promise((r) => setTimeout(r, 20));
    const html = await ws.exportHtml();
    expect(html).toContain('Exported');
    expect(html).toContain('<strong>body</strong>');
    expect(html).toContain('<!doctype html>');
    ws.destroy();
  });

  it('print delegates to window.print (PDF via the print stylesheet)', async () => {
    const ws = makeWorkspace();
    const spy = vi.fn();
    window.print = spy;
    ws.print();
    expect(spy).toHaveBeenCalledTimes(1);
    ws.destroy();
  });
});
