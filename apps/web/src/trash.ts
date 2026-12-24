/**
 * The trash of a library, for storage that has no trash of the system: the
 * browser and phones. A deleted note or folder moves to
 * `.trash/<time>/<its old path>`, so it can go back to its place. The folder
 * is hidden, and no list, search or graph sees it.
 *
 * Obsidian uses the same folder without a time. Such files show too.
 */
import type { TreeEntry, TreeStorageProvider } from '@onemark/storage';

export const TRASH = '.trash';

export interface TrashItem {
  /** Its path in the trash; `restore` and `erase` take it. */
  id: string;
  name: string;
  /** The folder it goes back to; empty for the library itself. */
  folder: string;
  deletedAt: number;
  /** Set for a folder: the files in it. */
  files?: number;
}

export interface Trash {
  /** Moves a note or a folder to the trash. The answer is its id there. */
  put(path: string): Promise<string>;
  /** The newest first. */
  list(): Promise<TrashItem[]>;
  /** Puts it back, beside a newer file with the same name. The answer is the path of each file. */
  restore(id: string): Promise<string[]>;
  /** Deletes it for good. */
  erase(id: string): Promise<void>;
}

const TIME = /^\d{13}$/;
/** The form of the first phone versions: `<time>-<name>`, without the folder. */
const OLD = /^(\d{13})-(.+)$/;

const split = (path: string): [folder: string, name: string] => {
  const at = path.lastIndexOf('/');
  return at < 0 ? ['', path] : [path.slice(0, at), path.slice(at + 1)];
};
const join = (folder: string, name: string): string => (folder === '' ? name : `${folder}/${name}`);

export function createTrash(tree: TreeStorageProvider, now: () => number = Date.now): Trash {
  let last = 0;
  const kindOf = (path: string): Promise<TreeEntry['kind'] | undefined> => tree.stat(path).then(({ kind }) => kind, () => undefined);

  async function freeName(folder: string, name: string): Promise<string> {
    const dot = name.lastIndexOf('.');
    const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let free = name;
    for (let n = 2; (await kindOf(join(folder, free))) !== undefined; n++) free = `${stem} ${n}${end}`;
    return free;
  }

  /** Moves one entry of the trash to a folder. Folders that are there already are filled. */
  async function moveBack(from: string, folder: string, name = split(from)[1]): Promise<string[]> {
    const target = join(folder, name);
    const kind = await kindOf(from);
    if (kind === undefined) throw new Error('it is not in the trash any more');
    if (kind === 'folder' && (await kindOf(target)) === 'folder') return moveContent(from, target);
    const free = await freeName(folder, name);
    const [place, current] = split(from);
    if (free !== current) await tree.renamePath(from, free);
    if (folder !== '') await tree.createFolder(folder);
    await tree.movePath(join(place, free), folder);
    const path = join(folder, free);
    if (kind === 'file') return [path];
    return (await tree.listTree(path)).filter((entry) => entry.kind === 'file').map((entry) => entry.path);
  }
  async function moveContent(from: string, folder: string): Promise<string[]> {
    const paths: string[] = [];
    for (const entry of await tree.listTree(from)) {
      if (split(entry.path)[0] === from) paths.push(...(await moveBack(entry.path, folder)));
    }
    return paths;
  }

  return {
    async put(path) {
      // Two deletions in one millisecond are still two.
      last = Math.max(now(), last + 1);
      while ((await kindOf(`${TRASH}/${last}`)) !== undefined) last++;
      const id = `${TRASH}/${last}`;
      const folder = join(id, split(path)[0]).replace(/\/$/, '');
      await tree.createFolder(folder);
      try {
        await tree.movePath(path, folder);
      } catch (error) {
        // The note is still in its place: leave no empty folder behind.
        if ((await kindOf(path)) !== undefined) await tree.deleteToTrash(id).catch(() => undefined);
        throw error;
      }
      return id;
    },

    async list() {
      if ((await kindOf(TRASH)) !== 'folder') return [];
      const entries = await tree.listTree(TRASH);
      const tops = entries.filter(({ path }) => split(path)[0] === TRASH);
      const items = tops.map((top): TrashItem | undefined => {
        const inside = entries.filter(({ path }) => path.startsWith(`${top.path}/`));
        const files = inside.filter(({ kind }) => kind === 'file');
        const old = OLD.exec(top.name);
        if (top.kind === 'file') {
          return { id: top.path, name: old?.[2] ?? top.name, folder: '', deletedAt: old ? Number(old[1]) : top.modifiedAt };
        }
        const isTimed = TIME.test(top.name);
        // Down the old path to the note or the folder that was deleted.
        let shown = top;
        for (;;) {
          const children = inside.filter(({ path }) => split(path)[0] === shown.path);
          const [only] = children;
          if (!only || children.length > 1 || (shown === top && !isTimed) || shown.kind === 'file') break;
          shown = only;
        }
        if (isTimed && shown === top && files.length === 0) return undefined; // nothing in it
        const from = shown === top ? '' : split(shown.path)[0].slice(top.path.length + 1);
        return {
          id: top.path,
          name: shown === top && old ? (old[2] as string) : shown.name,
          folder: from,
          deletedAt: isTimed ? Number(top.name) : old ? Number(old[1]) : Math.max(0, ...files.map(({ modifiedAt }) => modifiedAt)),
          ...(shown.kind === 'folder' ? { files: files.length } : {}),
        };
      });
      return items.filter((item) => item !== undefined).sort((a, b) => b.deletedAt - a.deletedAt);
    },

    async restore(id) {
      const name = split(id)[1];
      if (!TIME.test(name)) return moveBack(id, '', OLD.exec(name)?.[2] ?? name);
      const paths = await moveContent(id, '');
      await tree.deleteToTrash(id);
      return paths;
    },

    erase: (id) => tree.deleteToTrash(id),
  };
}
