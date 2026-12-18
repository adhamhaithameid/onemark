import { OpfsStorage, openOpfsRoot } from './opfs.js';
import { FsaStorage, pickFsaDirectory, type DirectoryPicker } from './fsa.js';

/**
 * The web bootstrap (onemark-g61.6): what the browser CAN do, decided by
 * feature detection only — never by sniffing the platform (ADR-0007, the
 * OQ-5 rule "the UI branches on capabilities, never on platform").
 *
 * - **OPFS** ships in every browser that runs the app: the app-owned tree
 *   (`OpfsStorage`), restored across launches.
 * - **FSA** (`showDirectoryPicker`) exists on Chromium: the picked real
 *   folder (`FsaStorage`). Where it is missing (Safari), the UI hides
 *   folder-opening and offers `importFiles`/`exportFile` instead — the
 *   Safari fallback is the app tree plus import/export, not a second
 *   provider.
 */

export interface WebStorageFeatures {
  /** The app-owned OPFS sandbox is available (every modern browser). */
  opfs: boolean;
  /** A real folder can be picked (File System Access API; Chromium family). */
  fsa: boolean;
}

/** The slices of `window` and `navigator` the check reads. */
export interface WebStorageEnvironment {
  windowLike?: { showDirectoryPicker?: unknown };
  navigatorLike?: { storage?: { getDirectory?: unknown } };
}

/**
 * Feature detection over the given (or the real) environment. A feature is
 * present only when it is a function — a stubbed property must not enable a
 * provider.
 */
export function detectWebStorageFeatures(env: WebStorageEnvironment = {}): WebStorageFeatures {
  const scope = env.windowLike ?? (globalThis as { showDirectoryPicker?: unknown });
  const picker = scope.showDirectoryPicker;
  const opfs = env.navigatorLike?.storage?.getDirectory;
  return {
    opfs: typeof opfs === 'function',
    fsa: typeof picker === 'function',
  };
}

/**
 * Opens the app-owned tree. Throws when OPFS is missing — callers are
 * expected to have asked `detectWebStorageFeatures` first, so a browser
 * below the floor fails loudly at boot, not silently later.
 */
export async function createOpfsTree(
  navigatorLike: { storage?: { getDirectory?: unknown } } = globalThis.navigator,
): Promise<OpfsStorage> {
  return new OpfsStorage(await openOpfsRoot(navigatorLike));
}

/**
 * Opens the OS folder picker (when the `fsa` feature is present) and wraps
 * the picked directory in an `FsaStorage`. Answers `undefined` when the
 * user cancels.
 */
export async function openFsaFolder(picker: DirectoryPicker): Promise<FsaStorage | undefined> {
  return pickFsaDirectory(picker);
}
