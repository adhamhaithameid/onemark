export type {
  DocumentRef,
  StorageProvider,
  TreeEntry,
  TreeStorageCapabilities,
  TreeStorageProvider,
} from './types.js';
export { assertSafeFileName } from './validate.js';
export { parseTreePath, type ParsedPath } from './path.js';
export { MemoryStorage } from './memory.js';
export { OpfsStorage, openOpfsRoot, type OpfsDirectoryHandle, type OpfsFileHandle } from './opfs.js';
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
export {
  WatchCore,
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
