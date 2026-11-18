import type { DocumentRef, StorageProvider, TreeEntry, TreeStorageProvider } from './types.js';
import { assertSafeFileName } from './validate.js';
import {
  isSelfOrDescendant,
  joinSegments,
  lastSegment,
  parentSegments,
  parseTreePath,
  type ParsedPath,
} from './path.js';

/**
 * Minimal structural views of the OPFS surface we use. Real browser handles
 * satisfy these interfaces; tests inject fakes with the same shape, which is
 * what lets the storage contract run outside a browser. The v2 tree surface
 * (onemark-g61.1) needs directories, so the directory handle gained
 * `getDirectoryHandle` and recursive `removeEntry` — both real OPFS API.
 */
export interface OpfsFileHandle {
  getFile(): Promise<{ text(): Promise<string>; lastModified: number; size: number }>;
  createWritable(options?: { keepExistingData?: boolean }): Promise<{
    write(data: string | BufferSource | Blob): Promise<void>;
    close(): Promise<void>;
  }>;
}

export interface OpfsDirectoryHandle {
  values(): AsyncIterable<{ kind: 'file' | 'directory'; name: string }>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<OpfsDirectoryHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}

const notFound = (e: unknown): boolean => e instanceof DOMException && e.name === 'NotFoundError';

/** UTF-16 code-unit order: deterministic across machines (no locale). */
const byName = (a: { name: string }, b: { name: string }): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/**
 * The web provider (ADR-0007): the app-private OPFS sandbox. The v1 view is
 * a **recent-files store** (OQ-5 resolution); the v2 surface (onemark-g61.1)
 * exposes the same sandbox as a folder tree.
 *
 * OPFS has no rename or move, so `renamePath`/`movePath`/`duplicatePath`
 * copy-then-delete; a failure between the two steps can in principle leave
 * both copies. The Tauri folder provider (onemark-g61.4) does real
 * filesystem moves and does not have this caveat.
 *
 * The real root comes from `navigator.storage.getDirectory()` at the call site
 * (it needs a browser); everything here only requires the structural handles,
 * so the full contract suite runs against injected fakes.
 */
export class OpfsStorage implements TreeStorageProvider, StorageProvider {
  readonly id = 'opfs' as const;
  readonly capabilities = {
    canOpenFolder: false,
    canWrite: true,
    canWatch: false,
    canTrash: false, // OPFS has no trash — deletes are permanent
  } as const;

  constructor(private readonly root: OpfsDirectoryHandle) {}

  // --- v1 recent-files surface ---

  async list(): Promise<DocumentRef[]> {
    const refs: DocumentRef[] = [];
    const walk = async (dir: OpfsDirectoryHandle, parent: readonly string[]): Promise<void> => {
      for await (const entry of dir.values()) {
        if (entry.kind === 'file') {
          const file = await dir.getFileHandle(entry.name).then((h) => h.getFile());
          refs.push({
            id: joinSegments(parent, entry.name),
            name: entry.name,
            path: joinSegments(parent, entry.name),
            size: file.size,
            modifiedAt: file.lastModified,
          });
        } else {
          await walk(await dir.getDirectoryHandle(entry.name), [...parent, entry.name]);
        }
      }
    };
    await walk(this.root, []);
    return refs.sort((a, b) => b.modifiedAt - a.modifiedAt);
  }

  async read(ref: DocumentRef): Promise<string> {
    try {
      const parsed = parseTreePath(ref.id);
      const parent = await this.dirAt(parentSegments(parsed.segments), false);
      const handle = await parent.getFileHandle(lastSegment(parsed.segments));
      return await handle.getFile().then((f) => f.text());
    } catch {
      throw new Error(`unknown document: ${ref.id}`);
    }
  }

  async put(input: { name: string; content: string }): Promise<{ ref: DocumentRef }> {
    const name = assertSafeFileName(input.name);
    const handle = await this.root.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(input.content);
    await writable.close();
    const file = await handle.getFile();
    return {
      ref: {
        id: name,
        name,
        path: name,
        size: file.size,
        modifiedAt: file.lastModified || Date.now(),
      },
    };
  }

  async remove(ref: DocumentRef): Promise<void> {
    const parsed = parseTreePath(ref.id);
    await this.removeNode(parsed);
  }

  // --- v2 tree surface (onemark-g61.1) ---

  async listTree(): Promise<TreeEntry[]> {
    const entries: TreeEntry[] = [];
    const walk = async (dir: OpfsDirectoryHandle, parent: readonly string[]): Promise<void> => {
      const files: Array<{ name: string; size: number; modifiedAt: number }> = [];
      const folders: Array<{ name: string; handle: OpfsDirectoryHandle }> = [];
      for await (const entry of dir.values()) {
        if (entry.kind === 'file') {
          const file = await dir.getFileHandle(entry.name).then((h) => h.getFile());
          files.push({ name: entry.name, size: file.size, modifiedAt: file.lastModified });
        } else {
          folders.push({ name: entry.name, handle: await dir.getDirectoryHandle(entry.name) });
        }
      }
      folders.sort(byName);
      files.sort(byName);
      for (const folder of folders) {
        const path = joinSegments(parent, folder.name);
        entries.push({ kind: 'folder', name: folder.name, path, size: 0, modifiedAt: 0 });
        await walk(folder.handle, [...parent, folder.name]);
      }
      for (const file of files) {
        const path = joinSegments(parent, file.name);
        entries.push({ kind: 'file', name: file.name, path, size: file.size, modifiedAt: file.modifiedAt });
      }
    };
    await walk(this.root, []);
    return entries;
  }

  async stat(path: string): Promise<TreeEntry> {
    const parsed = parseTreePath(path);
    if (parsed.segments.length === 0) throw new Error('the root is not an entry');
    const parent = await this.dirAt(parentSegments(parsed.segments), false);
    return this.statAt(parent, parsed.segments);
  }

  async createFile(path: string, content: string): Promise<TreeEntry> {
    const parsed = this.requireNonRoot(path, 'createFile');
    let parent: OpfsDirectoryHandle;
    try {
      parent = await this.dirAt(parentSegments(parsed.segments), false);
    } catch (e) {
      if (notFound(e)) {
        throw new Error(`parent folder does not exist: ${parentSegments(parsed.segments).join('/') || '(root)'}`);
      }
      throw e;
    }
    const name = lastSegment(parsed.segments);
    if (await this.entryExists(parent, name)) throw new Error(`an entry already exists at ${parsed.normalized}`);
    const handle = await parent.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
    const file = await handle.getFile();
    return {
      kind: 'file',
      name,
      path: parsed.normalized,
      size: file.size,
      modifiedAt: file.lastModified || Date.now(),
    };
  }

  async createFolder(path: string): Promise<TreeEntry> {
    const parsed = this.requireNonRoot(path, 'createFolder');
    let dir = this.root;
    for (const segment of parsed.segments) {
      // A file occupying any segment stops the walk.
      try {
        await dir.getFileHandle(segment);
        throw new Error(`a file occupies ${parsed.normalized}; cannot create a folder there`);
      } catch (e) {
        if (!notFound(e)) throw e;
      }
      dir = await dir.getDirectoryHandle(segment, { create: true });
    }
    return { kind: 'folder', name: lastSegment(parsed.segments), path: parsed.normalized, size: 0, modifiedAt: 0 };
  }

  async renamePath(path: string, newName: string): Promise<TreeEntry> {
    const parsed = this.requireNonRoot(path, 'renamePath');
    const renamed = parseTreePath(newName, 'new name');
    if (renamed.segments.length !== 1) {
      throw new Error('new name must be a single path segment (use movePath to change folders)');
    }
    const parent = await this.dirAt(parentSegments(parsed.segments), false);
    const name = lastSegment(parsed.segments);
    const target = renamed.segments[0] as string;
    if (await this.entryExists(parent, target)) throw new Error(`an entry already exists at ${target}`);
    await this.copyEntry(parent, name, parent, target);
    await parent.removeEntry(name, { recursive: true });
    return this.statAt(parent, [...parentSegments(parsed.segments), target]);
  }

  async movePath(from: string, toDir: string): Promise<TreeEntry> {
    const source = this.requireNonRoot(from, 'movePath');
    const destination = parseTreePath(toDir, 'to dir');
    // Self/descendant guard BEFORE any copy: a folder moved under itself would
    // recurse forever in the copy step. The root ('') is a legal destination.
    if (isSelfOrDescendant(destination.normalized, source.normalized)) {
      throw new Error(`cannot move ${source.normalized} into itself or a descendant`);
    }
    const sourceParent = await this.dirAt(parentSegments(source.segments), false);
    let targetDir: OpfsDirectoryHandle;
    try {
      targetDir = await this.dirAt(destination.segments, false);
    } catch (e) {
      if (notFound(e)) throw new Error(`${destination.normalized || 'the root'} is not a folder`);
      throw e;
    }
    const name = lastSegment(source.segments);
    if (await this.entryExists(targetDir, name)) {
      throw new Error(`an entry already exists at ${joinSegments(destination.segments, name)}`);
    }
    await this.copyEntry(sourceParent, name, targetDir, name);
    await sourceParent.removeEntry(name, { recursive: true });
    return this.statAt(targetDir, [...destination.segments, name]);
  }

  async duplicatePath(path: string): Promise<TreeEntry> {
    const parsed = this.requireNonRoot(path, 'duplicatePath');
    const parent = await this.dirAt(parentSegments(parsed.segments), false);
    const name = lastSegment(parsed.segments);
    const siblings = new Set<string>();
    for await (const entry of parent.values()) siblings.add(entry.name);
    const dot = name.lastIndexOf('.');
    const hasExt = dot > 0; // dotfiles ('.hidden') have no extension to keep
    const base = hasExt ? name.slice(0, dot) : name;
    const ext = hasExt ? name.slice(dot) : '';
    let n = 2;
    let copyName = `${base} (${n})${ext}`;
    while (siblings.has(copyName)) {
      n++;
      copyName = `${base} (${n})${ext}`;
    }
    await this.copyEntry(parent, name, parent, copyName);
    return this.statAt(parent, [...parentSegments(parsed.segments), copyName]);
  }

  async deleteToTrash(path: string): Promise<void> {
    const parsed = parseTreePath(path);
    await this.removeNode(parsed);
  }

  // --- internals ---

  private requireNonRoot(path: string, op: string): ParsedPath {
    const parsed = parseTreePath(path);
    if (parsed.segments.length === 0) throw new Error(`${op}: the root is not an entry`);
    return parsed;
  }

  /** Walks to the directory at `segments`; `create` builds missing folders. */
  private async dirAt(segments: readonly string[], create: boolean): Promise<OpfsDirectoryHandle> {
    let dir = this.root;
    for (const segment of segments) dir = await dir.getDirectoryHandle(segment, { create });
    return dir;
  }

  /** True when a file or a folder occupies `name` in `dir`. */
  private async entryExists(dir: OpfsDirectoryHandle, name: string): Promise<boolean> {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch (e) {
      if (!notFound(e)) throw e;
    }
    try {
      await dir.getDirectoryHandle(name);
      return true;
    } catch (e) {
      if (!notFound(e)) throw e;
    }
    return false;
  }

  private async statAt(dir: OpfsDirectoryHandle, segments: readonly string[]): Promise<TreeEntry> {
    const name = lastSegment(segments);
    try {
      const file = await dir.getFileHandle(name).then((h) => h.getFile());
      return { kind: 'file', name, path: segments.join('/'), size: file.size, modifiedAt: file.lastModified };
    } catch (e) {
      if (!notFound(e)) throw e;
    }
    try {
      await dir.getDirectoryHandle(name);
      return { kind: 'folder', name, path: segments.join('/'), size: 0, modifiedAt: 0 };
    } catch (e) {
      if (notFound(e)) throw new Error(`no such entry: ${segments.join('/')}`);
      throw e;
    }
  }

  /**
   * Copies the entry `fromName` in `sourceDir` to `toName` in `targetDir` —
   * file or deep folder. The caller checked the target is free.
   */
  private async copyEntry(
    sourceDir: OpfsDirectoryHandle,
    fromName: string,
    targetDir: OpfsDirectoryHandle,
    toName: string,
  ): Promise<void> {
    try {
      const file = await sourceDir.getFileHandle(fromName).then((h) => h.getFile());
      await this.writeFile(targetDir, toName, await file.text());
      return;
    } catch (e) {
      if (!notFound(e)) throw e;
    }
    const sourceFolder = await sourceDir.getDirectoryHandle(fromName);
    const targetFolder = await targetDir.getDirectoryHandle(toName, { create: true });
    await this.copyDirContents(sourceFolder, targetFolder);
  }

  private async copyDirContents(source: OpfsDirectoryHandle, target: OpfsDirectoryHandle): Promise<void> {
    for await (const entry of source.values()) {
      if (entry.kind === 'file') {
        const content = await source.getFileHandle(entry.name).then((h) => h.getFile().then((f) => f.text()));
        await this.writeFile(target, entry.name, content);
      } else {
        await this.copyDirContents(
          await source.getDirectoryHandle(entry.name),
          await target.getDirectoryHandle(entry.name, { create: true }),
        );
      }
    }
  }

  private async writeFile(dir: OpfsDirectoryHandle, name: string, content: string): Promise<void> {
    const writable = await dir.getFileHandle(name, { create: true }).then((h) => h.createWritable());
    await writable.write(content);
    await writable.close();
  }

  private async removeNode(parsed: ParsedPath): Promise<void> {
    if (parsed.segments.length === 0) throw new Error('cannot delete the root');
    try {
      const parent = await this.dirAt(parentSegments(parsed.segments), false);
      await parent.removeEntry(lastSegment(parsed.segments), { recursive: true });
    } catch (e) {
      if (notFound(e)) throw new Error(`no such entry: ${parsed.normalized}`);
      throw e;
    }
  }
}

/** The real browser root. Browser-only by definition — never import server-side. */
export async function openOpfsRoot(): Promise<OpfsDirectoryHandle> {
  const nav = navigator as Navigator & {
    storage?: { getDirectory(): Promise<OpfsDirectoryHandle> };
  };
  if (!nav.storage?.getDirectory) throw new Error('OPFS unavailable in this context');
  // The runtime handle satisfies the structural interface; the ambient DOM
  // types for OPFS iterators lag behind what browsers ship.
  return nav.storage.getDirectory() as unknown as OpfsDirectoryHandle;
}
