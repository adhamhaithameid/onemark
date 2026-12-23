import { HandleTreeStorage } from './handle-tree.js';
import type { TreeStorageCapabilities } from './types.js';

/**
 * Minimal structural views of the OPFS surface we use (onemark-g61.6 moved
 * the implementation into the shared `HandleTreeStorage` engine — the File
 * System Access API provider runs the exact same code). Real browser
 * handles satisfy these interfaces; tests inject `test/fake-handle-root.ts`,
 * which is what lets the storage contract run outside a browser.
 */
export interface OpfsFileHandle {
  getFile(): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; lastModified: number; size: number }>;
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

/**
 * The web app-tree provider (ADR-0007): the app-private OPFS sandbox that
 * every browser owns — the "tree" of the web bootstrap, and the Safari
 * fallback when the File System Access API is missing (files reach it
 * through `importFiles` and leave through `exportFile`, onemark-g61.6).
 * The v1 view is a recent-files store (OQ-5); the v2 surface
 * (onemark-g61.1) exposes the same sandbox as a folder tree.
 */
export class OpfsStorage extends HandleTreeStorage {
  readonly id = 'opfs' as const;
  readonly capabilities: TreeStorageCapabilities = {
    canOpenFolder: false,
    canWrite: true,
    canWatch: false,
    canTrash: false, // OPFS has no trash — deletes are permanent
  };

  constructor(root: OpfsDirectoryHandle) {
    super(root);
  }
}

/** The real browser root. Browser-only by definition — never import server-side. */
export async function openOpfsRoot(nav: { storage?: { getDirectory?: unknown } } = globalThis.navigator): Promise<OpfsDirectoryHandle> {
  if (!nav.storage?.getDirectory) throw new Error('OPFS unavailable in this context');
  // The runtime handle satisfies the structural interface; the ambient DOM
  // types for OPFS iterators lag behind what browsers ship.
  return (await (nav.storage.getDirectory as () => Promise<unknown>)()) as OpfsDirectoryHandle;
}
