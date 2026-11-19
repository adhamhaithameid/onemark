import { HandleTreeStorage } from './handle-tree.js';
import type { OpfsDirectoryHandle } from './opfs.js';
import type { TreeStorageCapabilities } from './types.js';

/**
 * The File System Access API provider (onemark-g61.6): a real folder the
 * user picked, on browsers that ship `showDirectoryPicker` (Chromium
 * family). Safari never sees this class — the bootstrap branches on
 * `detectWebStorageFeatures`, never on platform (ADR-0007).
 *
 * Real FSA directory handles satisfy the same structural surface as OPFS
 * handles (`values`, `getFileHandle`, `getDirectoryHandle`, `removeEntry`),
 * so this provider is the shared `HandleTreeStorage` engine over a
 * differently-sourced root; the contract suites prove both with one fake.
 *
 * Permission notes (caller's job, documented for the UI work):
 * - `showDirectoryPicker({ mode: 'readwrite' })` grants read/write for the
 *   session — `pickFsaDirectory` requests exactly that.
 * - Re-opening a remembered folder across launches needs the handle stored
 *   in IndexedDB (FileSystemHandles are structured-cloneable) plus
 *   `queryPermission`/`requestPermission` on load. That flow is UI-layer
 *   work and ships with the library shell, not here.
 */
export class FsaStorage extends HandleTreeStorage {
  readonly id = 'folder' as const;
  readonly capabilities: TreeStorageCapabilities = {
    canOpenFolder: true,
    canWrite: true,
    canWatch: false, // no browser file-watch API; the watch core is fed elsewhere
    canTrash: false, // no OS trash from a browser — deletes are permanent, the UI warns
  };

  constructor(root: OpfsDirectoryHandle) {
    super(root);
  }
}

/**
 * The one slice of `Window` this module needs, so tests inject a fake and
 * the provider never touches a global.
 */
export interface DirectoryPicker {
  showDirectoryPicker(options?: { mode?: 'read' | 'readwrite' | undefined }): Promise<OpfsDirectoryHandle>;
}

/**
 * Opens the OS folder picker and wraps the picked directory in an
 * `FsaStorage`. A user cancel (AbortError) answers `undefined`; every other
 * failure propagates (the UI shows it).
 */
export async function pickFsaDirectory(picker: DirectoryPicker): Promise<FsaStorage | undefined> {
  let root: OpfsDirectoryHandle;
  try {
    root = await picker.showDirectoryPicker({ mode: 'readwrite' });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return undefined;
    throw e;
  }
  return new FsaStorage(root);
}
