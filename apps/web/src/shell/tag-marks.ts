/** Pinned tags, notes pinned inside one tag, and the tag that is the workspace: they stay on this device. */
import type { KV } from './settings.js';

export interface TagMarks {
  pinned(): ReadonlySet<string>;
  /** Only this tag shows in the whole app, or undefined. */
  workspace(): string | undefined;
  togglePin(tag: string): void;
  /** The notes that are pinned in this tag only. */
  notesPinnedIn(tag: string): ReadonlySet<string>;
  setNotePins(tag: string, paths: readonly string[], isPinned: boolean): void;
  /** A note or a folder has a new path. */
  moveNote(from: string, to: string): void;
  setWorkspace(tag: string | undefined): void;
  /** A tag has a new name, or null when it is removed. */
  rename(from: string, to: string | null): void;
}

export function createTagMarks(kv: KV, libraryId: string): TagMarks {
  const key = `onemark.tags.${libraryId}`;
  let pinned = new Set<string>();
  let workspace: string | undefined;
  let notes = new Map<string, Set<string>>();
  try {
    const saved = JSON.parse(kv.getItem(key) ?? '{}') as { pinned?: unknown; workspace?: unknown; notes?: unknown };
    if (Array.isArray(saved.pinned)) pinned = new Set(saved.pinned.filter((tag) => typeof tag === 'string'));
    if (typeof saved.workspace === 'string') workspace = saved.workspace;
    if (typeof saved.notes === 'object' && saved.notes !== null) {
      for (const [tag, paths] of Object.entries(saved.notes)) {
        if (Array.isArray(paths)) notes.set(tag, new Set(paths.filter((path) => typeof path === 'string')));
      }
    }
  } catch {
    // a broken value costs the pins, never the start
  }
  const save = (): void => kv.setItem(key, JSON.stringify({ pinned: [...pinned], workspace, notes: Object.fromEntries([...notes].map(([tag, paths]) => [tag, [...paths]])) }));
  return {
    pinned: () => pinned,
    workspace: () => workspace,
    togglePin(tag) {
      const next = new Set(pinned);
      if (!next.delete(tag)) next.add(tag);
      pinned = next;
      save();
    },
    notesPinnedIn: (tag) => notes.get(tag) ?? new Set(),
    setNotePins(tag, paths, isPinned) {
      const next = new Set(notes.get(tag));
      for (const path of paths) {
        if (isPinned) next.add(path);
        else next.delete(path);
      }
      if (next.size > 0) notes.set(tag, next);
      else notes.delete(tag);
      save();
    },
    moveNote(from, to) {
      const moved = (path: string): string => (path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path);
      notes = new Map([...notes].map(([tag, paths]) => [tag, new Set([...paths].map(moved))]));
      save();
    },
    setWorkspace(tag) {
      workspace = tag;
      save();
    },
    rename(from, to) {
      const renamed = (tag: string): string | null =>
        tag !== from && !tag.startsWith(`${from}/`) ? tag : to === null ? null : to + tag.slice(from.length);
      pinned = new Set([...pinned].map(renamed).filter((tag) => tag !== null));
      if (workspace !== undefined) workspace = renamed(workspace) ?? undefined;
      const next = new Map<string, Set<string>>();
      for (const [tag, paths] of notes) {
        const name = renamed(tag);
        // The new name can be a tag that has pins already.
        if (name !== null) next.set(name, new Set([...(next.get(name) ?? []), ...paths]));
      }
      notes = next;
      save();
    },
  };
}
