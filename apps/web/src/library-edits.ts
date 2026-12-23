/**
 * Changes that go through many notes: links after a move, and tags. Rust
 * makes each new text and refuses an unsafe one (`rewrite.rs`); this module
 * reads and writes the files.
 */
import type { StorageProvider } from '@onemark/storage';

import type { NoteIndex, Relink } from './note-index.js';

export interface EditResult {
  changed: number;
  /** Notes that stay as they were: not writable, or no safe edit exists. */
  failed: string[];
}

async function editNotes(
  storage: StorageProvider,
  paths: string[],
  edit: (source: string, position: number) => Promise<string | null>,
): Promise<EditResult> {
  const result: EditResult = { changed: 0, failed: [] };
  for (const [position, path] of paths.entries()) {
    try {
      const name = path.split('/').pop() as string;
      const next = await edit(await storage.read({ id: path, name, path, size: 0, modifiedAt: 0 }), position);
      if (next === null) {
        result.failed.push(path);
        continue;
      }
      await storage.put({ name: path, content: next });
      result.changed++;
    } catch {
      result.failed.push(path);
    }
  }
  return result;
}

export const repairLinks = (storage: StorageProvider, index: NoteIndex, relinks: Relink[]): Promise<EditResult> =>
  editNotes(
    storage,
    relinks.map((relink) => relink.path),
    (source, position) => index.rewriteLinks(source, (relinks[position] as Relink).changes),
  );

/** Renames a tag and what is below it in every note; null removes it. */
export async function changeTag(
  storage: StorageProvider,
  index: NoteIndex,
  from: string,
  to: string | null,
): Promise<EditResult> {
  const notes = await index.query({ tag: from });
  return editNotes(storage, notes.map((note) => note.path), (source) => index.rewriteTag(source, from, to));
}

const count = (n: number): string => (n === 1 ? '1 note' : `${n} notes`);

/** What to tell the user, or undefined when nothing happened. */
export function describeEdits(what: string, { changed, failed }: EditResult): string | undefined {
  if (failed.length > 0) {
    const names = failed.slice(0, 3).join(', ') + (failed.length > 3 ? ', …' : '');
    return `${what} in ${count(changed)}. Not changed: ${names}`;
  }
  return changed > 0 ? `${what} in ${count(changed)}` : undefined;
}
