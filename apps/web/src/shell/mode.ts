/**
 * Mode architecture (onemark-4mr.9, ADR-0025): one shared core — engine,
 * renderer, StorageProvider, editor — behind two shell compositions. A shell
 * reads a capability config; nothing forks the core.
 *
 * The launch rule is DECIDED (2026-11-15, onemark-4mr.10): a `.md` opened by
 * double-click, file association, or drag-and-drop starts in Viewer mode; a
 * launch with no file resumes the last-used mode.
 */

export type AppMode = 'viewer' | 'notes';

/** Per-mode capability flags (ADR-0025 appendix matrix). */
export interface ModeCapabilities {
  /** Sidebar library: workspaces, tree, favourites, recents. */
  library: boolean;
  /** Multi-document tab strip. */
  tabs: boolean;
  /** Quick open (Cmd+P). */
  quickOpen: boolean;
  /** Command palette. */
  commandPalette: boolean;
  /** Live view (ADR-0027; Notes only). */
  liveView: boolean;
  /** Autosave + crash recovery (Notes only). */
  autosave: boolean;
  /** Metadata rule: Viewer writes no app metadata; Notes may. */
  writesAppMetadata: boolean;
}

export const MODE_CONFIGS: Readonly<Record<AppMode, ModeCapabilities>> = {
  viewer: {
    library: false,
    tabs: false,
    quickOpen: false,
    commandPalette: false,
    liveView: false,
    autosave: false,
    writesAppMetadata: false,
  },
  notes: {
    library: true,
    tabs: true,
    quickOpen: true,
    commandPalette: true,
    liveView: true,
    autosave: true,
    writesAppMetadata: true,
  },
};

export function resolveLaunchMode(input: {
  fileOpened: boolean;
  lastMode?: AppMode | undefined;
}): AppMode {
  if (input.fileOpened) return 'viewer';
  return input.lastMode ?? 'viewer';
}

export function otherMode(mode: AppMode): AppMode {
  return mode === 'viewer' ? 'notes' : 'viewer';
}

/** Minimal KV surface — localStorage in the app, a Map in tests. */
export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const MODE_SETTING_KEY = 'onemark.mode';

const MODES: ReadonlySet<string> = new Set(Object.keys(MODE_CONFIGS));

export function loadLastMode(kv: KV): AppMode | undefined {
  const stored = kv.getItem(MODE_SETTING_KEY);
  return stored !== null && MODES.has(stored) ? (stored as AppMode) : undefined;
}

export function saveLastMode(kv: KV, mode: AppMode): void {
  kv.setItem(MODE_SETTING_KEY, mode);
}
