/** Notes that the user protected from changes. The list stays on this device. */
import type { KV } from './settings.js';

export interface ReadOnlyNotes {
  has(path: string | undefined): boolean;
  toggle(path: string): void;
  /** A note or a folder has a new path. */
  move(from: string, to: string): void;
  forget(path: string): void;
}

export function createReadOnlyNotes(kv: KV, libraryId: string): ReadOnlyNotes {
  const key = `onemark.read-only.${libraryId}`;
  let paths = new Set<string>();
  try {
    const saved: unknown = JSON.parse(kv.getItem(key) ?? '[]');
    if (Array.isArray(saved)) paths = new Set(saved.filter((path) => typeof path === 'string'));
  } catch {
    // a broken value costs the marks, never the start
  }
  const isBelow = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);
  function save(next: Set<string>): void {
    if (next.size === paths.size && [...next].every((path) => paths.has(path))) return;
    paths = next;
    kv.setItem(key, JSON.stringify([...paths]));
  }
  return {
    has: (path) => path !== undefined && paths.has(path),
    toggle(path) {
      const next = new Set(paths);
      if (!next.delete(path)) next.add(path);
      save(next);
    },
    move: (from, to) => save(new Set([...paths].map((path) => (isBelow(path, from) ? to + path.slice(from.length) : path)))),
    forget: (gone) => save(new Set([...paths].filter((path) => !isBelow(path, gone)))),
  };
}
