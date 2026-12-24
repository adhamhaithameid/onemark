export type {
  DocumentRef,
  StorageProvider,
  TreeEntry,
  TreeStorageCapabilities,
  TreeStorageProvider,
} from './types.js';
export { assertSafeFileName } from './validate.js';
export {
  parseTreePath,
  joinSegments,
  isSelfOrDescendant,
  lastSegment,
  parentSegments,
  type ParsedPath,
} from './path.js';
export { MemoryStorage } from './memory.js';
export { OpfsStorage, openOpfsRoot, type OpfsDirectoryHandle, type OpfsFileHandle } from './opfs.js';
export type { DirectoryPicker } from './fsa.js';
export { FsaStorage, pickFsaDirectory } from './fsa.js';
export type { WebStorageEnvironment, WebStorageFeatures } from './web.js';
export { createOpfsTree, detectWebStorageFeatures, openFsaFolder } from './web.js';
export type { DownloadDocument, DownloadUrl, FileSaver, ImportFile } from './web-import-export.js';
export { downloadSaver, exportFile, importFiles } from './web-import-export.js';
export type {
  Workspace,
  WorkspaceRoot,
  WorkspaceRootProvider,
  WorkspaceStore,
} from './workspace.js';
export {
  assertWorkspaceName,
  compareMostRecentFirst,
  newWorkspaceId,
  sameWorkspaceRoot,
} from './workspace.js';
export { InMemoryWorkspaceStore } from './workspace-memory.js';
export type {
  IdbDatabase,
  IdbEventHandler,
  IdbFactory,
  IdbObjectStore,
  IdbOpenDbRequest,
  IdbRequest,
  IdbTransaction,
} from './workspace-idb.js';
export {
  IdbWorkspaceStore,
  WORKSPACE_DB_NAME,
  WORKSPACE_SCHEMA_VERSION,
} from './workspace-idb.js';
export { DesktopWorkspaceStore } from './workspace-desktop.js';
export type { DesktopStoreBackend, DesktopWorkspaceStoreOptions } from './workspace-desktop.js';
export type { AtomicSeam, JournalEntry, JournalStore, RecoveryResult } from './atomic.js';
export {
  AtomicStorageProvider,
  MemoryJournalStore,
  TEMP_SUFFIX,
  providerSeam,
  recoverDrafts,
  resolveConflict,
  tempNameFor,
  writeAtomic,
} from './atomic.js';
export type { AutosaveControllerOptions, AutosaveState } from './autosave.js';
export { AutosaveController } from './autosave.js';
export type { LibraryEntry, LibraryStore, LibraryStoreOptions } from './library.js';
export { DEFAULT_RECENT_LIMIT, LibraryStoreBase, entryKey } from './library.js';
export { InMemoryLibraryStore } from './library-memory.js';
export type { LibraryIdbOptions } from './library-idb.js';
export { IdbLibraryStore, LIBRARY_DB_NAME, LIBRARY_SCHEMA_VERSION } from './library-idb.js';
export {
  WatchCore,
  isHiddenFolder,
  isIgnoredWatchEvent,
  DEBOUNCE_MS,
  MAX_WAIT_MS,
  type RawWatchEvent,
  type WatchBatch,
} from './watch-core.js';
export {
  FullTextSearch,
  QuickOpenIndex,
  DEFAULT_SEARCH_LIMIT,
  scoreName,
  tokenize,
  type FullTextResult,
  type QuickOpenResult,
} from './search.js';
