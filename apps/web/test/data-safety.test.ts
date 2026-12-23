// @vitest-environment jsdom
/**
 * Data-safety regressions. Each test reproduces a way the app could lose or
 * overwrite the user's text.
 */
import { undo } from '@codemirror/commands';
import { loadNodeEngine } from '@onemark/engine/node';
import type { MarkdownEngine } from '@onemark/engine';
import { AtomicStorageProvider, MemoryStorage } from '@onemark/storage';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { toggleHeading } from '../src/formatting.js';
import { createWorkspace, type Workspace } from '../src/workspace.js';
import { formatOf, toEditor } from '../src/workspace/file-format.js';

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

describe('files from other systems', () => {
  it.each([
    ['CRLF and a byte order mark', '\ufeff# Win\r\n\r\nline\r\n', '\ufeff# Win\r\n\r\nline\r\nnew'],
    ['LF', '# Unix\n', '# Unix\nnew'],
    ['CR only', '# Old\rline\r', '# Old\rline\rnew'],
  ])('keeps %s', async (_, before, after) => {
    const v = await vault();
    await v.inner.createFile('x.md', before);
    await v.ws.openInTab(ref('x.md'));
    const end = v.ws.editor().state.doc.length;
    v.ws.editor().dispatch({ changes: { from: end, insert: 'new' } });
    await v.ws.save();
    expect(await v.read('x.md')).toBe(after);
  });
});

describe('two windows with the same note', () => {
  it('never drops the text of the other window', async () => {
    const v = await vault();
    await v.ws.openInTab(ref('README.md'));
    v.ws.setDocumentText('mine');
    await v.inner.remove(ref('README.md'));
    await v.inner.createFile('README.md', 'theirs');
    await expect(v.ws.save()).rejects.toThrow('changed on disk');
    expect(await v.read('README.md')).toBe('theirs');

    await v.ws.syncWithDisk(async () => true); // Keep mine
    await v.ws.save();
    expect(await v.read('README.md')).toBe('mine');
  });
});

describe('a block that the browser cannot sanitise', () => {
  it.each([
    ['a small note', undefined],
    ['a long note, in one chunk with good blocks', 10],
  ])('shows as inert text and leaves the rest of %s', async (_, virtualiseThresholdBytes) => {
    vi.stubGlobal('IntersectionObserver', class { observe(): void {} disconnect(): void {} });
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    const Real = window.DOMParser;
    // Safari's parser gives up on extreme nesting; here a marker does it.
    vi.stubGlobal(
      'DOMParser',
      class extends Real {
        override parseFromString(text: string, type: DOMParserSupportedType): Document {
          if (text.includes('DEEP')) throw new RangeError('Maximum call stack size exceeded');
          return super.parseFromString(text, type);
        }
      },
    );
    try {
      const renderHtml = async (): Promise<string[]> => [
        '<h1>Title</h1>',
        '<p>DEEP<img src=x onerror=alert(1)></p>',
        ...Array<string>(100).fill('<p>filler</p>'), // so the first two share a chunk
      ];
      ws = createWorkspace({
        engine,
        container,
        renderHtml,
        debounceMs: 0,
        ...(virtualiseThresholdBytes ? { virtualiseThresholdBytes } : {}),
      });
      ws.setDocumentText('x');
      await new Promise((resolve) => setTimeout(resolve, 50));
      const pane = container.querySelector('.onemark-preview-pane')!;
      expect(pane.querySelector('h1')?.textContent).toBe('Title');
      expect(pane.querySelector('pre')?.textContent).toBe('DEEP');
      expect(pane.querySelector('img')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the line ends of a file', () => {
  it.each([
    ['a\r\nb\nc\r\n', '\r\n'],
    ['a\r\nb\n', '\n'],
    ['a\r\nb\r', '\r\n'],
    ['no line end', '\n'],
  ])('%j uses %j', (file, lineEnd) => {
    expect(formatOf(file)).toEqual({ bom: false, lineEnd });
    expect(toEditor(file)).not.toContain('\r');
  });

  it('a byte order mark counts only at the start', () => {
    expect(formatOf('a\ufeff').bom).toBe(false);
    expect(toEditor('a\ufeff')).toBe('a\ufeff');
  });
});

describe('a note that cannot render', () => {
  it('opens with its source, and can be edited and saved', async () => {
    const inner = new MemoryStorage();
    await inner.createFile('a.md', '# <b>Alpha</b>');
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    const renderHtml = async (): Promise<string[]> => {
      throw new RangeError('Maximum call stack size exceeded.');
    };
    ws = createWorkspace({ engine, container, storage: new AtomicStorageProvider(inner), renderHtml, debounceMs: 0 });
    await ws.openInTab(ref('a.md'));
    expect(container.querySelector('.onemark-preview-pane pre')?.textContent).toBe('# <b>Alpha</b>');
    ws.setDocumentText('fixed');
    await ws.save();
    expect(await inner.read(ref('a.md'))).toBe('fixed');
  });
});
