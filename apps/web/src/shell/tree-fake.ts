/**
 * In-memory TreeStorageProvider — the local adapter (onemark-4mr.2). The v2
 * storage package lives on another branch, so the tree component tests and
 * demos run against this fake. Semantics mirror the g61.1 contract: DFS
 * listing with folders before files, mkdir -p, first-free `(2)` duplicates,
 * subtree delete, and the same rejections (unknown path, occupied target,
 * move into own descendant).
 */

import type { DocumentRef, TreeEntry, TreeStorageProvider } from './tree-types.js';

interface Node {
  kind: 'file' | 'folder';
  name: string;
  content: string;
  modifiedAt: number;
  children: Map<string, Node>;
}

const sortEntries = (a: TreeEntry, b: TreeEntry): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

export class MemoryTreeStorage implements TreeStorageProvider {
  readonly capabilities = {
    canOpenFolder: false,
    canWrite: true,
    canWatch: false,
    canTrash: false,
  } as const;

  private root: Node = { kind: 'folder', name: '', content: '', modifiedAt: 0, children: new Map() };
  private seq = 0;

  private now(): number {
    this.seq += 1;
    return 1_700_000_000_000 + this.seq;
  }

  private split(path: string): string[] {
    return path.split('/').filter((s) => s !== '');
  }

  private nodeAt(path: string): Node | undefined {
    let node = this.root;
    for (const segment of this.split(path)) {
      const next: Node | undefined = node.children.get(segment);
      if (!next) return undefined;
      node = next;
    }
    return node;
  }

  private parentOf(path: string): { folder: Node; name: string } | undefined {
    const segments = this.split(path);
    const name = segments[segments.length - 1];
    if (name === undefined) return undefined;
    const folder = this.nodeAt(segments.slice(0, -1).join('/'));
    return folder ? { folder, name } : undefined;
  }

  async listTree(): Promise<TreeEntry[]> {
    const entries: TreeEntry[] = [];
    const walk = (node: Node, prefix: string): void => {
      const folders: Node[] = [];
      const files: Node[] = [];
      for (const [name, child] of node.children) {
        if (child.kind === 'folder') folders.push(child);
        else files.push(child);
        void name;
      }
      folders.sort((a, b) => sortEntries(this.entryOf(a, prefix), this.entryOf(b, prefix)));
      for (const folder of folders) {
        const path = prefix === '' ? folder.name : `${prefix}/${folder.name}`;
        entries.push(this.entryOf(folder, prefix));
        walk(folder, path);
      }
      files.sort((a, b) => sortEntries(this.entryOf(a, prefix), this.entryOf(b, prefix)));
      for (const file of files) {
        entries.push(this.entryOf(file, prefix));
      }
    };
    walk(this.root, '');
    return entries;
  }

  private entryOf(node: Node, prefix: string): TreeEntry {
    const path = prefix === '' ? node.name : `${prefix}/${node.name}`;
    return {
      kind: node.kind,
      name: node.name,
      path,
      size: node.kind === 'file' ? node.content.length : 0,
      modifiedAt: node.modifiedAt,
    };
  }

  async stat(path: string): Promise<TreeEntry> {
    const node = this.nodeAt(path);
    if (!node || path === '') throw new Error(`unknown path: ${path}`);
    const parent = this.parentOf(path);
    return this.entryOf(node, parent ? this.split(path).slice(0, -1).join('/') : '');
  }

  async createFile(path: string, content: string): Promise<TreeEntry> {
    const parent = this.parentOf(path);
    if (!parent) throw new Error(`unknown parent folder: ${path}`);
    if (parent.folder.children.has(parent.name)) {
      throw new Error(`already exists: ${path}`);
    }
    const node: Node = {
      kind: 'file',
      name: parent.name,
      content,
      modifiedAt: this.now(),
      children: new Map(),
    };
    parent.folder.children.set(parent.name, node);
    return this.entryOf(node, this.split(path).slice(0, -1).join('/'));
  }

  async createFolder(path: string): Promise<TreeEntry> {
    let node = this.root;
    const segments = this.split(path);
    let prefix = '';
    for (const segment of segments) {
      let child = node.children.get(segment);
      if (!child) {
        child = { kind: 'folder', name: segment, content: '', modifiedAt: this.now(), children: new Map() };
        node.children.set(segment, child);
      } else if (child.kind !== 'folder') {
        throw new Error(`a file occupies: ${prefix === '' ? segment : `${prefix}/${segment}`}`);
      }
      node = child;
      prefix = prefix === '' ? segment : `${prefix}/${segment}`;
    }
    return this.entryOf(node, this.split(path).slice(0, -1).join('/'));
  }

  async renamePath(path: string, newName: string): Promise<TreeEntry> {
    const source = this.parentOf(path);
    const node = source?.folder.children.get(source.name);
    if (!source || !node) throw new Error(`unknown path: ${path}`);
    if (source.folder.children.has(newName)) throw new Error(`already exists: ${newName}`);
    source.folder.children.delete(source.name);
    node.name = newName;
    node.modifiedAt = this.now();
    source.folder.children.set(newName, node);
    const parentPath = this.split(path).slice(0, -1).join('/');
    return this.entryOf(node, parentPath);
  }

  async movePath(from: string, toDir: string): Promise<TreeEntry> {
    const source = this.parentOf(from);
    const node = source?.folder.children.get(source.name);
    const target = this.nodeAt(toDir);
    if (!source || !node) throw new Error(`unknown path: ${from}`);
    if (!target || target.kind !== 'folder') throw new Error(`not a folder: ${toDir}`);
    if (from === toDir || toDir.startsWith(`${from}/`)) {
      throw new Error('cannot move a folder into itself');
    }
    if (target.children.has(source.name)) throw new Error(`already exists in ${toDir}`);
    source.folder.children.delete(source.name);
    node.modifiedAt = this.now();
    target.children.set(source.name, node);
    return this.entryOf(node, toDir);
  }

  async duplicatePath(path: string): Promise<TreeEntry> {
    const node = this.nodeAt(path);
    const parent = this.parentOf(path);
    if (!node || !parent) throw new Error(`unknown path: ${path}`);
    const dot = node.name.lastIndexOf('.');
    const stem = dot > 0 ? node.name.slice(0, dot) : node.name;
    const ext = dot > 0 ? node.name.slice(dot) : '';
    let candidate = `${stem} (2)${ext}`;
    let n = 2;
    while (parent.folder.children.has(candidate)) {
      n += 1;
      candidate = `${stem} (${n})${ext}`;
    }
    const clone = (source: Node): Node => ({
      kind: source.kind,
      name: source.name,
      content: source.content,
      modifiedAt: this.now(),
      children: new Map([...source.children].map(([k, v]) => [k, clone(v)])),
    });
    const copy = clone(node);
    copy.name = candidate;
    parent.folder.children.set(candidate, copy);
    return this.entryOf(copy, this.split(path).slice(0, -1).join('/'));
  }

  async deleteToTrash(path: string): Promise<void> {
    const parent = this.parentOf(path);
    if (!parent || !parent.folder.children.has(parent.name)) {
      throw new Error(`unknown path: ${path}`);
    }
    parent.folder.children.delete(parent.name);
  }

  // v1 surface: a flat list over the files, newest first (the shell's flat
  // library list uses it through the StorageProvider base).
  readonly id = 'memory' as const;

  async list(): Promise<DocumentRef[]> {
    const tree = await this.listTree();
    return tree
      .filter((entry) => entry.kind === 'file')
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
      .map((entry) => ({ ...entry, id: entry.path }));
  }

  async read(ref: DocumentRef): Promise<string> {
    const node = this.nodeAt(ref.path);
    if (!node || node.kind !== 'file') throw new Error(`unknown document: ${ref.path}`);
    return node.content;
  }

  /** v1 surface: create at the root or overwrite an existing root file. */
  async put(input: { name: string; content: string }): Promise<{ ref: DocumentRef }> {
    const path = input.name;
    try {
      await this.stat(path);
      // Exists: overwrite by recreate (the fake has no in-place writer).
      await this.deleteToTrash(path);
    } catch {
      // Unknown path: fall through to create.
    }
    const entry = await this.createFile(path, input.content);
    return { ref: { ...entry, id: entry.path } };
  }

  async remove(ref: DocumentRef): Promise<void> {
    await this.deleteToTrash(ref.path);
  }
}
