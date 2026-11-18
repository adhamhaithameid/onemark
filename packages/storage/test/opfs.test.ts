import { storageContract, treeContract } from './contract.js';
import { OpfsStorage, type OpfsDirectoryHandle } from '../src/index.js';

/**
 * A structural fake of the OPFS surface the provider touches — the real
 * browser handles satisfy these interfaces by construction. Running the full
 * contract suite here means OPFS semantics are proven outside a browser.
 *
 * The v2 tree surface (onemark-g61.1) needs directories, so this fake is a
 * real nested tree; every handle is the one factory bound to a directory
 * node, exactly how browser handles behave.
 */
function makeFakeRoot(): OpfsDirectoryHandle {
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
          const f = dir.children.get(name);
          if (!f || f.kind !== 'file') throw notFound();
          return { text: async () => f.content, lastModified: f.lastModified, size: f.content.length };
        },
        async createWritable() {
          let written: string | null = null;
          return {
            write: async (data: string | BufferSource | Blob) => {
              if (typeof data !== 'string') throw new Error('fake accepts strings only');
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

storageContract('opfs (fake root)', async () => new OpfsStorage(makeFakeRoot()));
treeContract('opfs (fake root)', async () => new OpfsStorage(makeFakeRoot()));
