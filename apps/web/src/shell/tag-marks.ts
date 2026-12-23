/** Pinned tags and the tag that is the workspace: they stay on this device. */
import type { KV } from './settings.js';

export interface TagMarks {
  pinned(): ReadonlySet<string>;
  /** Only this tag shows in the whole app, or undefined. */
  workspace(): string | undefined;
  togglePin(tag: string): void;
  setWorkspace(tag: string | undefined): void;
  /** A tag has a new name, or null when it is removed. */
  rename(from: string, to: string | null): void;
}

export function createTagMarks(kv: KV, libraryId: string): TagMarks {
  const key = `onemark.tags.${libraryId}`;
  let pinned = new Set<string>();
  let workspace: string | undefined;
  try {
    const saved = JSON.parse(kv.getItem(key) ?? '{}') as { pinned?: unknown; workspace?: unknown };
    if (Array.isArray(saved.pinned)) pinned = new Set(saved.pinned.filter((tag) => typeof tag === 'string'));
    if (typeof saved.workspace === 'string') workspace = saved.workspace;
  } catch {
    // a broken value costs the pins, never the start
  }
  const save = (): void => kv.setItem(key, JSON.stringify({ pinned: [...pinned], workspace }));
  return {
    pinned: () => pinned,
    workspace: () => workspace,
    togglePin(tag) {
      const next = new Set(pinned);
      if (!next.delete(tag)) next.add(tag);
      pinned = next;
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
      save();
    },
  };
}
