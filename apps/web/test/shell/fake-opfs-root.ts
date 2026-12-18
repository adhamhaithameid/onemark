/**
 * A structural fake of a browser directory handle for the web app's tests.
 *
 * OPFS and File System Access API handles share one shape (`values`,
 * `getFileHandle`, `getDirectoryHandle`, `removeEntry`), and the storage
 * package drives both through that shape alone. The fake is a real nested
 * tree: every handle is bound to one directory node, as browser handles are.
 * The storage package keeps its own copy next to its contract suites
 * (`packages/storage/test/fake-handle-root.ts`); package tests are private,
 * so the web app cannot import it.
 */

import type { OpfsDirectoryHandle } from '@onemark/storage';

export function makeFakeOpfsRoot(): OpfsDirectoryHandle {
  type FileNode = { kind: 'file'; content: string; lastModified: number };
  type DirNode = { kind: 'dir'; children: Map<string, Node> };
  type Node = FileNode | DirNode;
  const root: DirNode = { kind: 'dir', children: new Map() };

  const notFound = () => new DOMException('NotFoundError', 'NotFoundError');

  const handleFor = (dir: DirNode): OpfsDirectoryHandle => ({
    async *values() {
      for (const [name, child] of dir.children) {
        yield { kind: child.kind === 'dir' ? ('directory' as const) : ('file' as const), name };
      }
    },
    async getFileHandle(name, options) {
      const existing = dir.children.get(name);
      if (existing?.kind === 'dir') throw notFound();
      if (!existing) {
        if (!options?.create) throw notFound();
        dir.children.set(name, { kind: 'file', content: '', lastModified: 0 });
      }
      return {
        async getFile() {
          const file = dir.children.get(name);
          if (!file || file.kind !== 'file') throw notFound();
          return { text: async () => file.content, lastModified: file.lastModified, size: file.content.length };
        },
        async createWritable() {
          let written: string | null = null;
          return {
            write: async (data: string | BufferSource | Blob) => {
              if (typeof data !== 'string') throw new Error('the fake accepts strings only');
              written = data;
            },
            close: async () => {
              dir.children.set(name, { kind: 'file', content: written ?? '', lastModified: Date.now() });
            },
          };
        },
      };
    },
    async getDirectoryHandle(name, options) {
      let existing = dir.children.get(name);
      if (existing?.kind === 'file') throw notFound();
      if (!existing) {
        if (!options?.create) throw notFound();
        const fresh: DirNode = { kind: 'dir', children: new Map() };
        dir.children.set(name, fresh);
        existing = fresh;
      }
      return handleFor(existing as DirNode);
    },
    async removeEntry(name, options) {
      const target = dir.children.get(name);
      if (!target) throw notFound();
      if (target.kind === 'dir' && target.children.size > 0 && !options?.recursive) {
        throw new DOMException('InvalidModificationError', 'InvalidModificationError');
      }
      dir.children.delete(name);
    },
  });

  return handleFor(root);
}

/** Reads one file through the handles, as a test would through the browser. */
export async function readFakeFile(root: OpfsDirectoryHandle, path: string): Promise<string> {
  const segments = path.split('/');
  const name = segments.pop();
  if (name === undefined) throw new Error(`empty path: ${path}`);
  let dir = root;
  for (const segment of segments) dir = await dir.getDirectoryHandle(segment);
  return (await (await dir.getFileHandle(name)).getFile()).text();
}
