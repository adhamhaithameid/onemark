// @vitest-environment jsdom
/**
 * Data-safety regressions. Each test reproduces a way the app could lose or
 * overwrite the user's text.
 */
import { undo } from '@codemirror/commands';
import { loadNodeEngine } from '@onemark/engine/node';
import type { MarkdownEngine } from '@onemark/engine';
import { AtomicStorageProvider, MemoryStorage } from '@onemark/storage';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { toggleHeading } from '../src/formatting.js';
import { createWorkspace, type Workspace } from '../src/workspace.js';

let engine: MarkdownEngine;
let ws: Workspace | undefined;

beforeAll(async () => {
  engine = await loadNodeEngine();
});

afterEach(() => {
  ws?.destroy();
  ws = undefined;
});

async function vault() {
  const inner = new MemoryStorage();
  await inner.createFile('README.md', 'root readme');
  await inner.createFolder('docs');
  await inner.createFile('docs/README.md', 'nested readme');
  const storage = new AtomicStorageProvider(inner);
  const container = document.createElement('div');
  document.body.replaceChildren(container);
  ws = createWorkspace({ engine, container, storage, debounceMs: 0, formatting: true });
  return { inner, ws, read: async (path: string) => inner.read({ ...(await inner.stat(path)), id: path }) };
}

const ref = (path: string) => ({ id: path, name: path.split('/').pop() as string, path, size: 0, modifiedAt: 0 });

describe('saving a document inside a folder', () => {
  it('writes the nested file and never the root file with the same name', async () => {
    const v = await vault();
    await v.ws.openInTab(ref('docs/README.md'));
    v.ws.setDocumentText('nested edit');
    await v.ws.save();
    expect(await v.read('docs/README.md')).toBe('nested edit');
    expect(await v.read('README.md')).toBe('root readme');
    expect(v.ws.currentRef()?.path).toBe('docs/README.md');
  });
});

describe('undo after opening a document', () => {
  it('never empties the document that was just loaded', async () => {
    const v = await vault();
    await v.ws.openInTab(ref('README.md'));
    undo(v.ws.editor());
    expect(v.ws.editor().state.doc.toString()).toBe('root readme');
  });
});

describe('changing a heading level', () => {
  it('replaces the marker instead of stacking a second one', async () => {
    const v = await vault();
    v.ws.setDocumentText('# Title');
    toggleHeading(v.ws.editor(), 2);
    expect(v.ws.editor().state.doc.toString()).toBe('## Title');
  });
});

describe('opening two notes quickly', () => {
  it('never shows the first note under the second one', async () => {
    const inner = new MemoryStorage();
    await inner.createFile('a.md', '# Alpha');
    await inner.createFile('b.md', '# Beta');
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    // The first note renders slowly, as a big one does.
    const renderHtml = async (source: string): Promise<string[]> => {
      await new Promise((resolve) => setTimeout(resolve, source.includes('Alpha') ? 60 : 5));
      return [`<h1>${source.slice(2)}</h1>`];
    };
    ws = createWorkspace({ engine, container, storage: new AtomicStorageProvider(inner), renderHtml, debounceMs: 30 });
    const first = ws.openInTab(ref('a.md'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await ws.openInTab(ref('b.md'));
    await first;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(container.querySelector('.onemark-preview-pane h1')?.textContent).toBe('Beta');
  });
});
