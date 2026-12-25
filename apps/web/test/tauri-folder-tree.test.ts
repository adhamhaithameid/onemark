import { describe, expect, it } from 'vitest';
import { storageContract, treeContract } from '@onemark/storage/test/contract.js';
import { createTrash } from '../src/trash.js';
import { TauriFolderTree, type DirEntry, type FolderTreeAdapter } from '../src/tauri-folder-tree.js';

/**
 * FolderStorage v2 (onemark-g61.4) against a fake filesystem adapter. The
 * provider logic — path validation, guards, ordering, filtering — runs
 * headlessly; the real shell maps the adapter onto the fs plugin and the
 * Rust commands (`verify_tree_path`, `trash_path`, `list_tree`, `copy_dir`),
 * which carry their own cargo tests including the symlink fixtures.
 */

const ROOT = '/Users/me/notes-repo';

/** One in-memory node. Symlinks carry a target that is never followed by the walk. */
type Node = { kind: 'file' | 'dir' | 'symlink'; content?: string; target?: string; mtime?: number };

/** In-memory FolderTreeAdapter: Linux-like (case-sensitive, no symlink magic). */
function fakeAdapter(seed: Record<string, Node> = {}) {
  const fs = new Map<string, Node>([
    [ROOT, { kind: 'dir' }],
    ...Object.entries(seed).map(([k, v]) => [`${ROOT}/${k}`, { ...v }] as [string, Node]),
  ]);
  let clock = 1000;
  const trashed: string[] = [];
  const vetoed = new Set<string>();

  const parentOf = (abs: string): string => abs.slice(0, abs.lastIndexOf('/'));
  const baseOf = (abs: string): string => abs.slice(abs.lastIndexOf('/') + 1);
  const isInside = (abs: string): boolean => abs === ROOT || abs.startsWith(`${ROOT}/`);

  const adapter: FolderTreeAdapter & { renameReplace(from: string, to: string): Promise<void> } = {
    async exists(path) {
      return fs.has(path);
    },
    async stat(path) {
      const node = fs.get(path);
      if (!node) throw new Error(`not found: ${path}`);
      if (node.kind === 'symlink') {
        // Like the OS: stat follows the link; a dangling or outside target
        // still answers (the OS resolves it, the scope does not care about
        // stat), so links stay visible in the tree.
        try {
          return await adapter.stat(node.target as string);
        } catch {
          return { size: 0, modifiedAt: 0 };
        }
      }
      if (node.kind === 'dir') return { size: 0, modifiedAt: 0 };
      return { size: (node.content ?? '').length, modifiedAt: node.mtime ?? 1000 };
    },
    async readTextFile(path) {
      const node = fs.get(path);
      if (!node || node.kind === 'dir') throw new Error(`not found: ${path}`);
      if (node.kind === 'symlink') return adapter.readTextFile(node.target as string);
      return node.content ?? '';
    },
    async writeTextFile(path, contents) {
      if (!isInside(path)) throw new Error(`outside root: ${path}`);
      const parent = fs.get(parentOf(path));
      if (!parent || parent.kind !== 'dir') throw new Error(`parent folder does not exist: ${parentOf(path)}`);
      clock += 1;
      fs.set(path, { kind: 'file', content: contents, mtime: clock });
    },
    async remove(path) {
      if (!fs.has(path)) throw new Error(`not found: ${path}`);
      for (const key of [...fs.keys()]) {
        if (key === path || key.startsWith(`${path}/`)) fs.delete(key);
      }
    },
    async readDirEntries(path) {
      if (!fs.has(path) || fs.get(path)?.kind === 'file') throw new Error(`not a folder: ${path}`);
      return [...fs.entries()]
        .filter(([p]) => parentOf(p) === path)
        .map(([p, n]) => ({ name: baseOf(p), kind: n.kind }) as DirEntry);
    },
    async createDir(path) {
      if (!isInside(path)) throw new Error(`outside root: ${path}`);
      const segments = path.slice(ROOT.length + 1).split('/');
      let walked = ROOT;
      for (const segment of segments) {
        walked = `${walked}/${segment}`;
        const node = fs.get(walked);
        if (node?.kind === 'file' || node?.kind === 'symlink') {
          throw new Error(`a file occupies ${segment}; cannot create a folder there`);
        }
        if (!node) fs.set(walked, { kind: 'dir' });
      }
    },
    async renameReplace(from, to) {
      // The POSIX replace the real command performs (onemark-76u.5.1).
      const source = fs.get(from);
      if (!source) throw new Error(`not found: ${from}`);
      const moved: Array<[string, Node]> = [];
      for (const [key, node] of fs.entries()) {
        if (key === from || key.startsWith(`${from}/`)) moved.push([key, { ...node }]);
      }
      for (const [key] of moved) {
        for (const k of [...fs.keys()]) {
          if (k === key || k.startsWith(`${key}/`)) fs.delete(k);
        }
      }
      for (const [key, node] of moved) {
        fs.set(`${to}${key.slice(from.length)}`, node);
      }
    },
    async renamePath(from, to) {
      if (!fs.has(from)) throw new Error(`not found: ${from}`);
      if (fs.has(to)) throw new Error(`an entry already exists at ${to}`);
      const moved: Array<[string, Node]> = [];
      for (const [key, node] of fs.entries()) {
        if (key === from || key.startsWith(`${from}/`)) moved.push([key, { ...node }]);
      }
        for (const [key] of moved) {
          for (const k of [...fs.keys()]) {
            if (k === key || k.startsWith(`${key}/`)) fs.delete(k);
          }
        }
      for (const [key, node] of moved) {
        fs.set(`${to}${key.slice(from.length)}`, node);
      }
    },
    async copyFile(from, to) {
      const node = fs.get(from);
      if (!node || node.kind === 'dir') throw new Error(`not found: ${from}`);
      if (fs.has(to)) throw new Error(`an entry already exists at ${to}`);
      clock += 1;
      fs.set(to, { kind: 'file', content: node.content ?? '', mtime: clock });
    },
    async copyDir(from, to) {
      if (fs.get(from)?.kind !== 'dir') throw new Error(`not a folder: ${from}`);
      if (fs.has(to)) throw new Error(`an entry already exists at ${to}`);
      for (const [key, node] of [...fs.entries()]) {
        if (key === from || key.startsWith(`${from}/`)) {
          fs.set(`${to}${key.slice(from.length)}`, { ...node });
        }
      }
    },
    async trash(path) {
      if (!fs.has(path)) throw new Error(`not found: ${path}`);
      trashed.push(path);
      await adapter.remove(path);
    },
    currentRoot() {
      return ROOT;
    },
    async openFolder() {
      return true;
    },
    async verifyInRootPath(root, relPath) {
      if (vetoed.has(relPath)) throw new Error(`vetoed by verify: ${relPath}`);
      if (relPath.split('/').some((s) => s === '..' || s === '')) {
        throw new Error('path escapes the open folder');
      }
      return `${root}/${relPath}`;
    },
  };
  /** Refuses the next provider call that verifies `relPath` (fake of a shell veto). */
  const veto = (relPath: string): void => {
    vetoed.add(relPath);
  };
  /** The fake filesystem as native walk rows (Rust `list_tree` output shape). */
  const nativeRows = () =>
    [...fs.entries()]
      .filter(([p]) => p !== ROOT)
      .map(([p, n]) => {
        const rel = p.slice(ROOT.length + 1);
        const name = baseOf(p);
        return {
          name,
          path: rel,
          kind: n.kind,
          size: n.kind === 'file' ? (n.content ?? '').length : 0,
          modifiedAtMs: n.mtime ?? (n.kind === 'file' ? 1000 : 0), // stat's fallback
        };
      });
  return Object.assign(adapter, { trashed, veto, nativeRows });
}

const make = async (seed?: Record<string, Node>, options?: { markdownOnly?: boolean; systemTrash?: boolean }) => {
  const adapter = fakeAdapter(seed);
  const provider = new TauriFolderTree(adapter, options);
  await provider.openFolder();
  return { provider, adapter };
};

const node = (content = ''): Node => ({ kind: 'file', content });

const readAt = (provider: TauriFolderTree, path: string): Promise<string> =>
  provider.read({ id: path, name: path.split('/').pop() as string, path, size: 0, modifiedAt: 0 });

storageContract('folder-tree (fake adapter)', async () => (await make()).provider);
treeContract('folder-tree (fake adapter)', async () => (await make()).provider);

describe('TauriFolderTree specifics', () => {
  it('on a phone: a delete is final, and the app keeps its own trash', async () => {
    const { provider, adapter } = await make({ 'a.md': node('x'), docs: { kind: 'dir' }, 'docs/b.md': node('y'), 'docs/pic.png': node('p') }, { systemTrash: false });
    expect(provider.capabilities.canTrash).toBe(false);
    await provider.deleteToTrash('a.md');
    expect(adapter.trashed).toEqual([]);
    const trash = createTrash(provider, () => 1_700_000_000_000);
    const id = await trash.put('docs');
    expect(await provider.listTree()).toEqual([]);
    // Everything of a folder comes back, also what no list shows.
    expect((await trash.restore(id)).sort()).toEqual(['docs/b.md', 'docs/pic.png']);
    expect(await readAt(provider, 'docs/pic.png')).toBe('p');
    expect(await trash.list()).toEqual([]);
  });

  it('renameReplace replaces the target and leaves the OS trash alone', async () => {
    const { provider, adapter } = await make({ 'notes.md': node('old') });
    await provider.createFile('notes.md.onemark-tmp', 'new');
    await provider.renameReplace('notes.md.onemark-tmp', 'notes.md');
    expect(await readAt(provider, 'notes.md')).toBe('new');
    expect((await provider.listTree()).map((e) => e.path)).toEqual(['notes.md']); // the temp is gone
    expect(adapter.trashed).toEqual([]);
  });

  it('renameReplace refuses before it touches the file system', async () => {
    const { provider, adapter } = await make({ 'notes.md': node('old') });
    await provider.createFile('notes.md.onemark-tmp', 'new');
    adapter.veto('notes.md');
    await expect(provider.renameReplace('notes.md.onemark-tmp', 'notes.md')).rejects.toThrow(/veto/);
    expect(await readAt(provider, 'notes.md')).toBe('old');
    expect(await readAt(provider, 'notes.md.onemark-tmp')).toBe('new');
    expect(adapter.trashed).toEqual([]);
  });

  it('is the trash-capable folder provider and reports watch support when the adapter has it', async () => {
    const plain = await make();
    expect(plain.provider.id).toBe('folder');
    expect(plain.provider.capabilities).toEqual({
      canOpenFolder: true,
      canWrite: true,
      canWatch: false,
      canTrash: true,
    });
  });

  it('filters the tree to markdown files by default; folders always show', async () => {
    const { provider } = await make({
      'readme.md': node('# hi'),
      'photo.png': { kind: 'file', content: 'PNG' },
      'Cargo.toml': { kind: 'file', content: '[package]' },
      'assets': { kind: 'dir' },
    });
    const paths = (await provider.listTree()).map((e) => e.path);
    expect(paths).toEqual(['assets', 'readme.md']);
  });

  it('shows every file with the showAll option', async () => {
    const { provider } = await make(
      {
        'readme.md': node('# hi'),
        'photo.png': { kind: 'file', content: 'PNG' },
        'assets': { kind: 'dir' },
      },
      { markdownOnly: false },
    );
    const paths = (await provider.listTree()).map((e) => e.path);
    expect(paths).toEqual(['assets', 'photo.png', 'readme.md']);
  });

  it('filters the recent-files list the same way', async () => {
    const { provider } = await make({
      'a.md': node('A'),
      'b.png': { kind: 'file', content: 'PNG' },
    });
    const names = (await provider.list()).map((r) => r.name);
    expect(names).toEqual(['a.md']);
  });

  it('refuses a write when the shell verify command vetoes the path, without touching the disk', async () => {
    const { provider, adapter } = await make({ 'taken.md': node('x') });
    adapter.veto('new.md');
    await expect(provider.createFile('new.md', 'v')).rejects.toThrow(/veto/);
    await expect(provider.stat('new.md')).rejects.toThrow();
    adapter.veto('other.md');
    await expect(provider.renamePath('taken.md', 'other.md')).rejects.toThrow(/veto/);
    expect(await provider.stat('taken.md')).toMatchObject({ name: 'taken.md' });
  });

  it('maps a symlink entry into the tree as a file and refuses to duplicate through it', async () => {
    const { provider } = await make({
      'a.md': node('A'),
      'link.md': { kind: 'symlink', target: '/outside/a.md' },
    });
    const link = await provider.stat('link.md');
    expect(link.kind).toBe('file'); // TreeEntry has file | folder only
    await expect(provider.duplicatePath('link.md')).rejects.toThrow(/symlink/i);
    expect((await provider.listTree()).filter((e) => e.name.startsWith('link'))).toHaveLength(1);
  });

  it('refuses to delete through a symlink that the shell verification resolves outside the root', async () => {
    const { provider, adapter } = await make({
      'link.md': { kind: 'symlink', target: '/outside/x.md' },
    });
    // The fake verify approves plain segments; the REAL Rust command is what
    // refuses this case (cargo test). Here the provider must still fail
    // closed rather than silently remove the link when the adapter refuses.
    adapter.veto('link.md');
    await expect(provider.deleteToTrash('link.md')).rejects.toThrow();
  });

  it('trashes through the adapter trash command and keeps the ref usable until then', async () => {
    const { provider, adapter } = await make({ 'gone.md': node('x') });
    await provider.deleteToTrash('gone.md');
    expect(adapter.trashed).toEqual([`${ROOT}/gone.md`]);
    await expect(provider.stat('gone.md')).rejects.toThrow();
  });

  it('the native one-call walk produces exactly the per-directory walk output', async () => {
    const { provider, adapter } = await make({
      'Zeta': { kind: 'dir' },
      'Zeta/empty': { kind: 'dir' },
      'Zeta/inner.md': node('3'),
      'Beta.md': node('2'),
      'alpha.md': node('1'),
      'photo.png': { kind: 'file', content: 'PNG' },
    });
    const walked = await provider.listTree();
    adapter.listTreeNative = async () => adapter.nativeRows();
    const native = await provider.listTree();
    expect(native).toEqual(walked);
    expect(walked.map((e) => e.path)).toEqual([
      'Zeta',
      'Zeta/empty',
      'Zeta/inner.md',
      'Beta.md', // markdown filter drops photo.png
      'alpha.md',
    ]);
  });

  it('leaves out a folder that holds only files of other programs', async () => {
    const { provider, adapter } = await make({});
    adapter.listTreeNative = async () =>
      ([['code', 'dir'], ['code/src', 'dir'], ['code/src/main.rs', 'file'], ['code/README.md', 'file'], ['app', 'dir'], ['app/a.ts', 'file'], ['new', 'dir']] as const).map(
        ([path, kind]) => ({ path, name: path.split('/').pop() as string, kind, size: 1, modifiedAtMs: 1 }),
      );
    expect((await provider.listTree()).map((e) => e.path)).toEqual(['code', 'code/README.md', 'new']);
  });
});
