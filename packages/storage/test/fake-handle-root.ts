import type { OpfsDirectoryHandle } from '../src/index.js';

/**
 * A structural fake of the browser directory-handle surface (OPFS and File
 * System Access API handles share the same shape: `values`, `getFileHandle`,
 * `getDirectoryHandle`, `removeEntry`) — the real browser handles satisfy
 * these interfaces by construction. Running the full contract suite against
 * it proves tree semantics outside a browser.
 *
 * Shared by the OPFS provider tests and the FSA provider tests; the fake is
 * a real nested tree and every handle is bound to one directory node,
 * exactly how browser handles behave.
 */
export function makeFakeHandleRoot(): OpfsDirectoryHandle {
  type FileNode = { kind: 'file'; content: Uint8Array; lastModified: number };
  type DirNode = { kind: 'dir'; children: Map<string, Node> };
  type Node = FileNode | DirNode;
  const root: DirNode = { kind: 'dir', children: new Map() };

  /** As Chromium and WebKit do, measured on 2026-12-24. */
  const wrongKind = () => new DOMException('TypeMismatchError', 'TypeMismatchError');
  const notFound = () => new DOMException('NotFoundError', 'NotFoundError');

  const handleFor = (dir: DirNode): OpfsDirectoryHandle => ({
    async *values() {
      for (const [name, child] of dir.children) {
        yield { kind: child.kind === 'dir' ? ('directory' as const) : ('file' as const), name };
      }
    },
    async getFileHandle(name, options) {
      const existing = dir.children.get(name);
      if (existing?.kind === 'dir') throw wrongKind();
      if (!existing) {
        if (!options?.create) throw notFound();
        dir.children.set(name, { kind: 'file', content: new Uint8Array(), lastModified: 0 });
      }
      return {
        async getFile() {
          const f = dir.children.get(name);
          if (!f || f.kind !== 'file') throw notFound();
          return { arrayBuffer: async () => f.content.slice().buffer, lastModified: f.lastModified, size: f.content.length };
        },
        async createWritable() {
          let written = new Uint8Array();
          return {
            write: async (data: string | BufferSource | Blob) => {
              if (typeof data === 'string') written = new TextEncoder().encode(data);
              else if (data instanceof ArrayBuffer) written = new Uint8Array(data.slice(0));
              else throw new Error('fake accepts strings and buffers only');
            },
            close: async () => {
              dir.children.set(name, { kind: 'file', content: written, lastModified: Date.now() });
            },
          };
        },
      };
    },
    async getDirectoryHandle(name, options) {
      let existing = dir.children.get(name);
      if (existing?.kind === 'file') throw wrongKind();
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
