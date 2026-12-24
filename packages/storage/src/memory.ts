import type { DocumentRef, StorageProvider, TreeEntry, TreeStorageProvider } from './types.js';
import { assertSafeFileName } from './validate.js';
import {
  isSelfOrDescendant,
  joinSegments,
  lastSegment,
  parentSegments,
  parseTreePath,
} from './path.js';
import { isHiddenFolder } from './watch-core.js';

type FileNode = { kind: 'file'; content: string; modifiedAt: number };
type DirNode = { kind: 'dir'; children: Map<string, Node> };
type Node = FileNode | DirNode;

const emptyDir = (): DirNode => ({ kind: 'dir', children: new Map() });

/** UTF-16 code-unit order: deterministic across machines (no locale). */
const byName = (a: [string, Node], b: [string, Node]): number =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;

/**
 * In-memory provider: the reference semantics for the contract suites and a
 * test double everywhere else. Nothing here is persistent by design.
 *
 * The v2 tree surface (onemark-g61.1) keeps an explicit directory tree; the
 * v1 recent-files view (OQ-5) is derived from it: every file at any depth,
 * newest first, with the full path as the stable id.
 */
export class MemoryStorage implements TreeStorageProvider, StorageProvider {
  readonly id = 'memory' as const;
  readonly capabilities = {
    canOpenFolder: false,
    canWrite: true,
    canWatch: false,
    canTrash: false, // nothing to trash into — deletes are permanent
  } as const;

  private readonly root = emptyDir();

  // --- v1 recent-files surface (derived view over the tree) ---

  async list(): Promise<DocumentRef[]> {
    const files: DocumentRef[] = [];
    const walk = (dir: DirNode, parent: string[]): void => {
      for (const [name, node] of dir.children) {
        const path = joinSegments(parent, name);
        if (node.kind === 'file') {
          files.push({ id: path, name, path, size: node.content.length, modifiedAt: node.modifiedAt });
        } else {
          walk(node, [...parent, name]);
        }
      }
    };
    walk(this.root, []);
    return files.sort((a, b) => b.modifiedAt - a.modifiedAt);
  }

  async read(ref: DocumentRef): Promise<string> {
    const node = this.resolve(parseTreePath(ref.id).segments);
    if (!node || node.kind !== 'file') throw new Error(`unknown document: ${ref.id}`);
    return node.content;
  }

  async put(input: { name: string; content: string }): Promise<{ ref: DocumentRef }> {
    const name = assertSafeFileName(input.name);
    const existing = this.root.children.get(name);
    const modifiedAt = Math.max(Date.now(), (existing?.kind === 'file' ? existing.modifiedAt : 0) + 1);
    this.root.children.set(name, { kind: 'file', content: input.content, modifiedAt });
    const node = this.root.children.get(name) as FileNode;
    return { ref: { id: name, name, path: name, size: node.content.length, modifiedAt } };
  }

  async remove(ref: DocumentRef): Promise<void> {
    const parsed = parseTreePath(ref.id);
    this.deleteNode(parsed.segments);
  }

  // --- v2 tree surface (onemark-g61.1) ---

  async listTree(folder = ''): Promise<TreeEntry[]> {
    const start = parseTreePath(folder).segments;
    const top = this.resolveDir(start);
    if (!top) throw new Error(`no such folder: ${folder}`);
    const entries: TreeEntry[] = [];
    const walk = (dir: DirNode, parent: string[]): void => {
      const folders: Array<[string, DirNode]> = [];
      const files: Array<[string, FileNode]> = [];
      for (const pair of dir.children) (pair[1].kind === 'dir' ? folders : files).push(pair as never);
      folders.sort(byName);
      files.sort(byName);
      for (const [name, node] of folders) {
        if (start.length === 0 && isHiddenFolder(name)) continue;
        const path = joinSegments(parent, name);
        entries.push({ kind: 'folder', name, path, size: 0, modifiedAt: 0 });
        walk(node, [...parent, name]);
      }
      for (const [name, node] of files) {
        const path = joinSegments(parent, name);
        entries.push({ kind: 'file', name, path, size: node.content.length, modifiedAt: node.modifiedAt });
      }
    };
    walk(top, [...start]);
    return entries;
  }

  async stat(path: string): Promise<TreeEntry> {
    const parsed = parseTreePath(path);
    if (parsed.segments.length === 0) throw new Error('the root is not an entry');
    const node = this.resolve(parsed.segments);
    if (!node) throw new Error(`no such entry: ${parsed.normalized}`);
    return this.entryFor(parsed.segments, node);
  }

  async createFile(path: string, content: string): Promise<TreeEntry> {
    const parsed = parseTreePath(path);
    if (parsed.segments.length === 0) throw new Error('cannot create the root');
    const parent = this.resolveDir(parentSegments(parsed.segments));
    if (!parent) {
      throw new Error(`parent folder does not exist: ${parentSegments(parsed.segments).join('/')}`);
    }
    const name = lastSegment(parsed.segments);
    if (parent.children.has(name)) throw new Error(`an entry already exists at ${parsed.normalized}`);
    const node: FileNode = { kind: 'file', content, modifiedAt: Date.now() };
    parent.children.set(name, node);
    return this.entryFor(parsed.segments, node);
  }

  async createFolder(path: string): Promise<TreeEntry> {
    const parsed = parseTreePath(path);
    if (parsed.segments.length === 0) throw new Error('the root already exists');
    let dir = this.root;
    for (const segment of parsed.segments) {
      const next = dir.children.get(segment);
      if (!next) {
        const fresh = emptyDir();
        dir.children.set(segment, fresh);
        dir = fresh;
      } else if (next.kind === 'dir') {
        dir = next;
      } else {
        throw new Error(`a file occupies ${parsed.normalized}; cannot create a folder there`);
      }
    }
    return { kind: 'folder', name: lastSegment(parsed.segments), path: parsed.normalized, size: 0, modifiedAt: 0 };
  }

  async renamePath(path: string, newName: string): Promise<TreeEntry> {
    const parsed = parseTreePath(path);
    const renamed = parseTreePath(newName, 'new name');
    if (renamed.segments.length !== 1) {
      throw new Error('new name must be a single path segment (use movePath to change folders)');
    }
    const parent = this.resolveDir(parentSegments(parsed.segments));
    if (!parent) throw new Error(`no such entry: ${parsed.normalized}`);
    const name = lastSegment(parsed.segments);
    const node = parent.children.get(name);
    if (!node) throw new Error(`no such entry: ${parsed.normalized}`);
    const target = renamed.segments[0] as string;
    if (parent.children.has(target)) throw new Error(`an entry already exists at ${target}`);
    parent.children.delete(name);
    parent.children.set(target, node);
    if (node.kind === 'file') node.modifiedAt = Date.now();
    return this.entryFor([...parentSegments(parsed.segments), target], node);
  }

  async movePath(from: string, toDir: string): Promise<TreeEntry> {
    const source = parseTreePath(from);
    const destination = parseTreePath(toDir, 'to dir');
    const fromDir = this.resolveDir(parentSegments(source.segments));
    if (!fromDir) throw new Error(`no such entry: ${source.normalized}`);
    const name = lastSegment(source.segments);
    const node = fromDir.children.get(name);
    if (!node) throw new Error(`no such entry: ${source.normalized}`);
    const targetDirNode = this.resolveDir(destination.segments);
    if (!targetDirNode) throw new Error(`${destination.normalized || 'the root'} is not a folder`);
    if (node.kind === 'dir' && isSelfOrDescendant(destination.normalized, source.normalized)) {
      throw new Error(`cannot move ${source.normalized} into itself or a descendant`);
    }
    const targetPath = joinSegments(destination.segments, name);
    if (targetDirNode.children.has(name)) throw new Error(`an entry already exists at ${targetPath}`);
    fromDir.children.delete(name);
    targetDirNode.children.set(name, node);
    return this.entryFor([...destination.segments, name], node);
  }

  async duplicatePath(path: string): Promise<TreeEntry> {
    const parsed = parseTreePath(path);
    const parent = this.resolveDir(parentSegments(parsed.segments));
    if (!parent) throw new Error(`no such entry: ${parsed.normalized}`);
    const name = lastSegment(parsed.segments);
    const node = parent.children.get(name);
    if (!node) throw new Error(`no such entry: ${parsed.normalized}`);
    const copyName = this.freeVariantName(parent, name);
    parent.children.set(copyName, this.deepCopy(node));
    return this.entryFor([...parentSegments(parsed.segments), copyName], parent.children.get(copyName) as Node);
  }

  async deleteToTrash(path: string): Promise<void> {
    const parsed = parseTreePath(path);
    this.deleteNode(parsed.segments);
  }

  // --- internals ---

  private resolve(segments: readonly string[]): Node | undefined {
    let node: Node = this.root;
    for (const segment of segments) {
      if (node.kind !== 'dir') return undefined;
      node = node.children.get(segment) as Node;
      if (!node) return undefined;
    }
    return node;
  }

  /** The directory at `segments`, or undefined when missing or occupied by a file. */
  private resolveDir(segments: readonly string[]): DirNode | undefined {
    const node = this.resolve(segments);
    return node?.kind === 'dir' ? node : undefined;
  }

  private deleteNode(segments: readonly string[]): void {
    if (segments.length === 0) throw new Error('cannot delete the root');
    const parent = this.resolveDir(parentSegments(segments));
    const name = lastSegment(segments);
    if (!parent || !parent.children.has(name)) {
      throw new Error(`no such entry: ${segments.join('/')}`);
    }
    parent.children.delete(name);
  }

  private entryFor(segments: readonly string[], node: Node): TreeEntry {
    const name = lastSegment(segments);
    const path = segments.join('/');
    return node.kind === 'file'
      ? { kind: 'file', name, path, size: node.content.length, modifiedAt: node.modifiedAt }
      : { kind: 'folder', name, path, size: 0, modifiedAt: 0 };
  }

  /** First free `base (2).ext`-style variant of `name` among the parent's children. */
  private freeVariantName(parent: DirNode, name: string): string {
    const dot = name.lastIndexOf('.');
    const hasExt = dot > 0; // dotfiles ('.hidden') have no extension to keep
    const base = hasExt ? name.slice(0, dot) : name;
    const ext = hasExt ? name.slice(dot) : '';
    for (let n = 2; ; n++) {
      const candidate = `${base} (${n})${ext}`;
      if (!parent.children.has(candidate)) return candidate;
    }
  }

  private deepCopy(node: Node): Node {
    if (node.kind === 'file') return { kind: 'file', content: node.content, modifiedAt: Date.now() };
    const copy = emptyDir();
    for (const [name, child] of node.children) copy.children.set(name, this.deepCopy(child));
    return copy;
  }
}
