import { describe, expect, it } from 'vitest';
import {
  OpfsStorage,
  createOpfsTree,
  detectWebStorageFeatures,
  downloadSaver,
  exportFile,
  importFiles,
  openFsaFolder,
  type DirectoryPicker,
  type DownloadDocument,
  type DownloadUrl,
  type DocumentRef,
  type FileSaver,
  type ImportFile,
} from '../src/index.js';
import { makeFakeHandleRoot } from './fake-handle-root.js';

/**
 * The web bootstrap (onemark-g61.6): capability-driven, never
 * platform-sniffing (ADR-0007). The UI asks `detectWebStorageFeatures`
 * what the browser CAN do — OPFS everywhere, FSA where the picker exists
 * (Chromium) — and branches on that; Safari falls back to the OPFS app
 * tree with import/export.
 */

describe('detectWebStorageFeatures', () => {
  const env = (picker: unknown, opfs: unknown) => ({
    windowLike: { showDirectoryPicker: picker },
    navigatorLike: { storage: { getDirectory: opfs } },
  });

  it('reports both features on Chromium', () => {
    expect(detectWebStorageFeatures(env(function pick() {}, function dir() {}))).toEqual({
      opfs: true,
      fsa: true,
    });
  });

  it('reports OPFS only where the FSA picker is missing (Safari)', () => {
    expect(detectWebStorageFeatures(env(undefined, function dir() {}))).toEqual({
      opfs: true,
      fsa: false,
    });
  });

  it('reports neither when the browser has no OPFS and no picker', () => {
    expect(detectWebStorageFeatures(env(undefined, undefined))).toEqual({
      opfs: false,
      fsa: false,
    });
  });

  it('checks function identity, not mere property presence', () => {
    expect(detectWebStorageFeatures(env('yes', {})).fsa).toBe(false);
    expect(detectWebStorageFeatures(env(undefined, { getDirectory: 'yes' })).opfs).toBe(false);
  });
});

describe('createOpfsTree', () => {
  it('wraps the navigator OPFS root in an OpfsStorage', async () => {
    const root = makeFakeHandleRoot();
    const nav = { storage: { getDirectory: () => Promise.resolve(root) } };
    const tree = await createOpfsTree(nav);
    expect(tree).toBeInstanceOf(OpfsStorage);
    await tree.createFile('hello.md', '# hi');
    expect(await tree.stat('hello.md')).toMatchObject({ size: 4 });
  });

  it('throws a clear error when OPFS is missing', async () => {
    const nav = { storage: {} };
    await expect(createOpfsTree(nav)).rejects.toThrow(/OPFS/);
  });
});

describe('openFsaFolder', () => {
  it('returns an FsaStorage over the picked handle', async () => {
    const root = makeFakeHandleRoot();
    const picker: DirectoryPicker = { showDirectoryPicker: () => Promise.resolve(root) };
    const fsa = await openFsaFolder(picker);
    expect(fsa).toBeDefined();
  });

  it('answers undefined on user cancel', async () => {
    const picker: DirectoryPicker = {
      showDirectoryPicker: () => Promise.reject(new DOMException('aborted', 'AbortError')),
    };
    expect(await openFsaFolder(picker)).toBeUndefined();
  });
});

describe('importFiles (the Safari and general import path)', () => {
  const makeFile = (name: string, content: string): ImportFile => ({
    name,
    text: async () => content,
  });

  it('writes files into the tree root and reports their entries', async () => {
    const tree = new OpfsStorage(makeFakeHandleRoot());
    const entries = await importFiles(tree, [makeFile('a.md', 'A'), makeFile('b.md', 'B')]);
    expect(entries.map((e) => e.path).sort()).toEqual(['a.md', 'b.md']);
    expect(await tree.read(await refByPath(tree, 'a.md'))).toBe('A');
  });

  it('imports into an existing subfolder without wiping it', async () => {
    const tree = new OpfsStorage(makeFakeHandleRoot());
    await tree.createFolder('inbox');
    await tree.createFile('inbox/keep.md', 'K');
    const entries = await importFiles(tree, [makeFile('new.md', 'N')], 'inbox');
    expect(entries.map((e) => e.path)).toEqual(['inbox/new.md']);
    expect(await tree.read(await refByPath(tree, 'inbox/keep.md'))).toBe('K');
  });

  it('replaces an existing file at the same path (re-import wins)', async () => {
    const tree = new OpfsStorage(makeFakeHandleRoot());
    await tree.createFile('a.md', 'old');
    await importFiles(tree, [makeFile('a.md', 'new')]);
    expect(await tree.read(await refByPath(tree, 'a.md'))).toBe('new');
  });

  it('refuses a hostile file name through the tree seam', async () => {
    const tree = new OpfsStorage(makeFakeHandleRoot());
    await expect(importFiles(tree, [makeFile('../escape.md', 'x')])).rejects.toThrow();
    expect(await tree.listTree()).toEqual([]);
  });
});

describe('exportFile (the Safari and general export path)', () => {
  it('hands the document content to the saver under the file name', async () => {
    const tree = new OpfsStorage(makeFakeHandleRoot());
    await tree.createFile('notes.md', 'body text');
    const saved: Array<[string, string | Uint8Array]> = [];
    const saver: FileSaver = { save: async (name, content) => void saved.push([name, content]) };
    await exportFile(tree, await refByPath(tree, 'notes.md'), saver);
    expect(saved).toEqual([['notes.md', 'body text']]);
  });

  it('rejects for an unknown ref', async () => {
    const tree = new OpfsStorage(makeFakeHandleRoot());
    const saver: FileSaver = { save: async () => undefined };
    await expect(
      exportFile(tree, { id: 'nope', name: 'nope', path: 'nope', size: 0, modifiedAt: 0 }, saver),
    ).rejects.toThrow();
  });
});

describe('downloadSaver (the browser FileSaver, faked DOM)', () => {
  it('clicks an object-URL anchor and revokes it', async () => {
    const urls: string[] = [];
    const types: string[] = [];
    const revoked: string[] = [];
    const anchors: Array<{ href: string; download: string; clicked: boolean }> = [];
    const doc = {
      createElement(tag: string) {
        if (tag !== 'a') throw new Error('fake expects an anchor');
        const anchor = { href: '', download: '', clicked: false };
        anchors.push(anchor);
        return {
          set href(value: string) {
            anchor.href = value;
          },
          set download(value: string) {
            anchor.download = value;
          },
          click() {
            anchor.clicked = true;
          },
        };
      },
      body: {
        appendChild(child: unknown): void {
          void child;
        },
        removeChild(child: unknown): void {
          void child;
        },
      },
    };
    const url = {
      createObjectURL(blob: Blob): string {
        types.push(blob.type);
        const u = `blob:fake-${urls.length + 1}`;
        urls.push(u);
        return u;
      },
      revokeObjectURL(u: string): void {
        revoked.push(u);
      },
    };
    const saver = downloadSaver(doc as unknown as DownloadDocument, url as unknown as DownloadUrl);
    await saver.save('notes.md', 'body');
    expect(urls).toEqual(['blob:fake-1']);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.clicked).toBe(true);
    expect(anchors[0]?.download).toBe('notes.md');
    expect(revoked).toEqual(['blob:fake-1']);
    await saver.save('a.epub', new Uint8Array([1]));
    expect(types).toEqual(['text/markdown', 'application/epub+zip']);
  });
});

async function refByPath(tree: OpfsStorage, path: string): Promise<DocumentRef> {
  const ref = (await tree.list()).find((r) => r.path === path);
  if (!ref) throw new Error(`no ref for ${path}`);
  return ref;
}
