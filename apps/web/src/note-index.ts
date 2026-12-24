/**
 * The client of the Rust note index (`crates/onemark-index`). The web app
 * asks the WASM build in the worker; the Tauri app asks the native build.
 * Both answer the same JSON, so the rest of the app sees one interface.
 */
import type { TreeStorageProvider } from '@onemark/storage';

export interface NoteRow {
  path: string;
  title: string;
  snippet: string;
  tags: string[];
  modifiedAt: number;
  tasksDone: number;
  tasksTotal: number;
  words: number;
}

export interface NoteQuery {
  text?: string;
  tag?: string;
  /** Every note must have this tag too. */
  workspace?: string;
  folder?: string;
  /** Notes in this folder do not show. */
  hidden?: string;
  openTasks?: boolean;
  untagged?: boolean;
  since?: number;
  byTitle?: boolean;
  limit?: number;
}

export interface NoteOverview {
  notes: number;
  untagged: number;
  openTasks: number;
  tags: Array<{ tag: string; count: number }>;
}

export interface LinkChange {
  form: 'wiki' | 'url';
  from: string;
  to: string;
}

/** The links of one note that a move breaks. */
export interface Relink {
  /** Where the note is after the move. */
  path: string;
  changes: LinkChange[];
}

export interface NoteGraph {
  /** A node without a path is a note that a link names but that is missing. */
  nodes: Array<{ path: string | null; title: string; tags: string[] }>;
  /** Positions in `nodes`: from, to. */
  links: Array<[number, number]>;
  /** Where to draw each node; Rust makes the layout. */
  places: Array<[number, number]>;
}

export interface NoteIndex {
  /** Reads the notes that changed since the last call. */
  refresh(): Promise<void>;
  query(query: NoteQuery): Promise<NoteRow[]>;
  overview(limits?: { workspace?: string; hidden?: string }): Promise<NoteOverview>;
  /** The note that a link in `from` means, or null. */
  resolve(target: string, from: string): Promise<string | null>;
  backlinks(path: string): Promise<NoteRow[]>;
  /** Notes that name this one without a link to it. */
  mentions(path: string): Promise<NoteRow[]>;
  /** What to repair when a note or folder moves. Ask before the move. */
  relink(from: string, to: string): Promise<Relink[]>;
  /** The new text, or null when no safe edit exists. */
  rewriteLinks(source: string, changes: LinkChange[]): Promise<string | null>;
  rewriteTag(source: string, from: string, to: string | null): Promise<string | null>;
  graph(): Promise<NoteGraph>;
}

type Ask = (request: string) => Promise<string>;

function client(ask: Ask, refresh: () => Promise<void>): NoteIndex {
  const send = async <T>(request: Record<string, unknown>): Promise<T> =>
    JSON.parse(await ask(JSON.stringify(request))) as T;
  // Two refreshes at the same time would read the same files twice. A call
  // during a refresh starts one more after it, so no change is missed.
  let running: Promise<void> | undefined;
  let again = false;
  const run = async (): Promise<void> => {
    do {
      again = false;
      await refresh();
    } while (again);
  };
  return {
    refresh() {
      if (running) again = true;
      else running = run().finally(() => (running = undefined));
      return running;
    },
    query: (query) => send({ op: 'query', query }),
    overview: (limits) => send({ op: 'overview', ...limits }),
    resolve: (target, from) => send({ op: 'resolve', target, from }),
    backlinks: (path) => send({ op: 'backlinks', path }),
    mentions: (path) => send({ op: 'mentions', path }),
    relink: (from, to) => send({ op: 'relink', from, to }),
    rewriteLinks: (source, changes) => send({ op: 'rewriteLinks', source, changes }),
    rewriteTag: (source, from, to) => send({ op: 'rewriteTag', source, from, to }),
    graph: () => send({ op: 'graph' }),
  };
}

export const isNotePath = (path: string): boolean => /\.(md|markdown)$/i.test(path);

/** Web: this side reads the files and hands their text to the worker. */
export function createWebNoteIndex(tree: TreeStorageProvider, ask: Ask): NoteIndex {
  return client(ask, async () => {
    const files = (await tree.listTree()).filter((e) => e.kind === 'file' && isNotePath(e.path));
    const times = new Map(files.map((e) => [e.path, e.modifiedAt]));
    const listing = [...times];
    const stale = JSON.parse(await ask(JSON.stringify({ op: 'sync', listing }))) as string[];
    for (const path of stale) {
      const name = path.split('/').pop() as string;
      const modifiedAt = times.get(path) as number;
      // A file that is not text stays in the list by its name. It says why it
      // does not open; a note that is only gone from the list looks lost.
      const source = await tree.read({ id: path, name, path, size: 0, modifiedAt }).catch(() => '');
      await ask(JSON.stringify({ op: 'upsert', path, source, modifiedAt }));
    }
  });
}

/** Tauri: Rust reads the folder itself, so no text crosses the bridge. */
export function createShellNoteIndex(
  invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>,
  root: string,
): NoteIndex {
  return client(
    (request) => invoke<string>('library_index', { request }),
    () => invoke<void>('library_index_folder', { root }),
  );
}
