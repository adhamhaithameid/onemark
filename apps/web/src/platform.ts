/**
 * The two hosts of the app. Everything that differs between the browser and
 * the Tauri shell is in this file; the interface above it is the same.
 */
import {
  AtomicStorageProvider,
  FsaStorage,
  IdbLibraryStore,
  InMemoryLibraryStore,
  MemoryJournalStore,
  MemoryStorage,
  OpfsStorage,
  downloadSaver,
  openOpfsRoot,
  type LibraryStore,
  type OpfsDirectoryHandle,
  type TreeStorageProvider,
} from '@onemark/storage';

import { createFolderMemory, createIdbFolderStore, type FolderHandle } from './folder-memory.js';
import { createShellNoteIndex, createWebNoteIndex } from './note-index.js';
import type { Library } from './shell/app-shell.js';
import { attempt, type MenuItem } from './shell/overlays.js';
import type { KV } from './shell/settings.js';

export interface Host {
  kv: KV;
  library: Library;
  /** Items of the library menu; `use` replaces the open library. */
  menu(use: (library: Library) => void, importFiles: (files: Iterable<File>) => void): MenuItem[];
  /** Subscribes to commands and files that come from the system. */
  listen?(on: { command(id: string): void; openNote(path: string): void; link(url: string): void }): Promise<void>;
}

/** The start text of a new library: shows what the app does by using it. */
const WELCOME = `# Welcome to OneMark

Your notes are plain Markdown files. **Read** shows a note as GitHub does. **Edit** changes it.

- [x] Open OneMark
- [ ] Write a note
- [ ] Give it a tag, like #start/here

> [!TIP]
> Type \`/\` on an empty line to insert a block, or \`[[\` to link to another note.

| Syntax | Result |
| :-- | :-- |
| \`**bold**\` | **bold** |
| \`~~gone~~\` | ~~gone~~ |
| \`[[Note]]\` | a link to a note |
`;

// ── Browser ─────────────────────────────────────────────────────────────

const browserKV: KV = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};

type Ask = (request: string) => Promise<string>;

async function fileAt(root: OpfsDirectoryHandle, path: string, create = false) {
  const parts = path.split('/');
  const name = parts.pop() as string;
  let folder = root;
  for (const part of parts) folder = await folder.getDirectoryHandle(part, { create });
  return folder.getFileHandle(name, { create });
}

function readAsUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('cannot read the image'));
    reader.readAsDataURL(file);
  });
}

const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('onemark') : undefined;

/** FNV-1a: a short name for a path, never a secret. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(16);
}

/** A note alone in a page of its own. */
function openNotePage(library: string, note: string): void {
  const query = new URLSearchParams({ note, library });
  // No link between the two pages: each keeps its own state.
  window.open(`./?${query}`, '_blank', 'popup,noopener,width=860,height=900');
}

/** The note of this page, when the address names one of this library. */
async function noteOfPage(library: Library): Promise<string | undefined> {
  const query = new URLSearchParams(location.search);
  const note = query.get('note');
  if (note === null || query.get('library') !== library.id) return undefined;
  return library.tree.stat(note).then(({ kind }) => (kind === 'file' ? note : undefined), () => undefined);
}

function browserLibrary(
  id: string,
  name: string,
  tree: TreeStorageProvider,
  root: OpfsDirectoryHandle | undefined,
  markers: LibraryStore,
  ask: Ask,
): Library {
  return {
    id,
    name,
    tree,
    storage: new AtomicStorageProvider(tree, new MemoryJournalStore()),
    index: createWebNoteIndex(tree, ask),
    markers,
    // Two browser tabs share the storage, and the browser reports nothing.
    announce: () => channel?.postMessage(id),
    ...(id === 'memory' || id === 'none' ? {} : { openWindow: async (path: string) => openNotePage(id, path) }),
    async watch(onChange) {
      const listen = (event: MessageEvent): void => {
        if (event.data === id) onChange();
      };
      channel?.addEventListener('message', listen);
      return () => channel?.removeEventListener('message', listen);
    },
    async image(path) {
      try {
        if (!root) return null;
        return await readAsUrl((await (await fileAt(root, path)).getFile()) as unknown as Blob);
      } catch {
        return null;
      }
    },
    async exportFiles(files) {
      for (const { name, bytes } of files) await downloadSaver().save(name, bytes);
      return ''; // the browser says where
    },
    async saveImage(path, bytes) {
      if (!root) throw new Error('images need browser storage');
      const file = await (await fileAt(root, path, true)).createWritable();
      await file.write(bytes as unknown as BufferSource);
      await file.close();
    },
  };
}

type PickedFolder = OpfsDirectoryHandle & FolderHandle;
type FolderPicker = (options: { mode: 'readwrite' }) => Promise<PickedFolder>;

export async function browserHost(ask: Ask): Promise<Host> {
  // Inside the promise: some private windows have no `indexedDB` at all.
  const markers = await Promise.resolve()
    .then(() => IdbLibraryStore.open(indexedDB))
    .catch(() => new InMemoryLibraryStore());
  let library: Library;
  try {
    const root = await openOpfsRoot();
    const tree = new OpfsStorage(root);
    library = browserLibrary('root', 'My notes', tree, root, markers, ask);
    if ((await tree.listTree()).length === 0) await tree.createFile('Welcome.md', WELCOME);
  } catch {
    library = browserLibrary('memory', 'My notes', new MemoryStorage(), undefined, new InMemoryLibraryStore(), ask);
    library.notice = 'This browser does not let OneMark store notes. Notes are lost when you close this page.';
  }
  const own = library;
  const pick = (window as unknown as { showDirectoryPicker?: FolderPicker }).showDirectoryPicker;
  const memory = await createFolderMemory<PickedFolder>(
    // Inside the call: some private windows have no `indexedDB` at all.
    { load: async () => createIdbFolderStore<PickedFolder>(indexedDB).load(), save: async (list) => createIdbFolderStore<PickedFolder>(indexedDB).save(list) },
    browserKV,
  );
  const inFolder = (root: PickedFolder): Library =>
    browserLibrary(`folder:${root.name}`, root.name, new FsaStorage(root), root, markers, ask);
  const last = pick ? await memory.reopen() : undefined;
  if (last) library = inFolder(last);
  const note = await noteOfPage(library);
  if (note !== undefined) library.singleFile = note;
  return {
    kv: browserKV,
    library,
    menu: (use, importFiles) => [
      ...(pick
        ? [
            {
              label: 'Open folder…',
              icon: 'folder' as const,
              run: () =>
                void pick.call(window, { mode: 'readwrite' }).then(
                  (root) => {
                    void memory.remember(root);
                    use(inFolder(root));
                  },
                  () => undefined, // the user closed the picker
                ),
            },
            ...memory.folders().map((root) => ({
              label: `Open ${root.name}`,
              icon: 'folder' as const,
              run: () =>
                void memory.allow(root).then((isAllowed) => {
                  if (!isAllowed) return;
                  void memory.remember(root);
                  use(inFolder(root));
                }),
            })),
          ]
        : []),
      addFiles(importFiles),
      { label: 'My notes', icon: 'notes', run: () => (void memory.leave(), use(own)) },
    ],
  };
}

// ── Tauri ───────────────────────────────────────────────────────────────

interface Launch {
  root: string | null;
  file: string | null;
  canPickFolder: boolean;
  recentFolders: string[];
}

/** The user picks files, and copies of them go into the library. */
const addFiles = (importFiles: (files: Iterable<File>) => void): MenuItem => ({
  label: 'Add Markdown files…',
  icon: 'plus',
  run: () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.md,.markdown,.txt,text/markdown,text/plain';
    input.addEventListener('change', () => importFiles(input.files ?? []));
    input.click();
  },
});

export async function shellHost(ask: Ask): Promise<Host> {
  const [{ shellInvoke }, { appDataKV }, { AppDataLibraryStore }, adapters, { TauriFolderTree }] = await Promise.all([
    import('./shell-invoke.js'),
    import('./app-data-kv.js'),
    import('./app-data-library.js'),
    import('./tauri-folder-tree-adapter.js'),
    import('./tauri-folder-tree.js'),
  ]);
  const invoke = shellInvoke();
  const [kv, launch] = await Promise.all([appDataKV(), invoke<Launch>('library_launch')]);
  const markers = new AppDataLibraryStore(invoke);
  const adapter = await adapters.createDesktopAdapter();

  // The web view starts no downloads, and the dialog of a phone saves one file.
  const exportFiles: Library['exportFiles'] = async (all) => {
    const files = launch.canPickFolder || all.length === 1 ? all : [(await import('./export/zip.js')).zipFiles('OneMark notes.zip', all)];
    return invoke<string | null>('library_export', {
      files: await Promise.all(files.map(async ({ name, bytes }) => ({ name, data: (await readAsUrl(new Blob([bytes as BlobPart]))).split(',')[1] ?? '' }))),
    });
  };

  /** Phones have no window that shows a file in its folder. */
  const showExport = (): Promise<void> => invoke<void>('library_show_export');
  let replace: (library: Library) => void = () => undefined;
  async function open(root: string, singleFile?: string, isNew = false): Promise<Library> {
    adapter.useRoot(root);
    const tree = new TauriFolderTree(adapter, { systemTrash: launch.canPickFolder });
    const storage = new AtomicStorageProvider(
      tree,
      // A file window keeps its own journal: the journal of the library must
      // not be replayed against another folder, and two windows must not
      // write one journal.
      adapters.createAppDataJournal(invoke, singleFile === undefined ? 'drafts.json' : `drafts-file-${shortHash(`${root}/${singleFile}`)}.json`),
    );
    try {
      await storage.recoverDrafts();
    } catch (error) {
      console.warn('OneMark: draft recovery failed', error);
    }
    const mobile = !launch.canPickFolder;
    if ((mobile || isNew) && (await tree.listTree()).length === 0) await tree.createFile('Welcome.md', WELCOME);
    return {
      id: root,
      name: mobile ? 'My notes' : (root.split(/[\\/]/).pop() ?? root),
      tree,
      storage,
      index: createShellNoteIndex(invoke, root),
      markers,
      image: (relPath) => invoke<string>('library_read_image', { root, relPath }).catch(() => null),
      saveImage: (relPath, bytes) => invoke('library_write_image', { root, relPath, bytes: [...bytes] }),
      exportFiles,
      // Mobile systems do not report changes in an app's own folder.
      ...(mobile
        ? {}
        : {
            showExport,
            watch: (onChange: (paths?: string[]) => void) => adapter.watchFolder(onChange),
            openWindow: (relPath: string) => invoke<void>('library_open_window', { root, relPath }),
          }),
      ...(singleFile === undefined ? {} : { singleFile }),
    };
  }

  /** No folder yet: an empty library that asks for one. */
  function none(): Library {
    const library = browserLibrary('none', 'OneMark', new MemoryStorage(), undefined, new InMemoryLibraryStore(), ask);
    library.exportFiles = exportFiles;
    library.showExport = showExport;
    library.notice = 'Your notes are files in a folder. Open one, or press New note: OneMark then makes the folder OneMark in your documents.';
    library.begin = async () => replace(await open(await invoke<string>('library_begin'), undefined, true));
    return library;
  }

  return {
    kv,
    library: launch.root === null ? none() : await open(launch.root, launch.file ?? undefined),
    menu: (use, importFiles) => {
      replace = use;
      return launch.canPickFolder
        ? [
            {
              label: 'Open folder…',
              icon: 'folder',
              run: () =>
                void attempt('The folder did not open.', async () => {
                  const root = await invoke<string | null>('library_pick');
                  if (root !== null) use(await open(root));
                }),
            },
            { label: 'Open file…', icon: 'note', run: () => void attempt('The file did not open.', () => invoke('library_open_files')) },
            addFiles(importFiles),
            ...launch.recentFolders.map((folder) => ({
              label: folder.split(/[\\/]/).slice(-2).join('/'),
              icon: 'notes' as const,
              run: () =>
                void attempt('The folder did not open.', async () => use(await open(await invoke<string>('library_reopen', { folder })))),
            })),
          ]
        : [addFiles(importFiles)];
    },
    async listen(on) {
      const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const window = getCurrentWebviewWindow();
      await window.listen<string>('onemark://menu', (event) => on.command(event.payload));
      await window.listen<string>('onemark://open-note', (event) => on.openNote(event.payload));
      // Rust keeps the links until this window takes them: one can start the app.
      const takeLinks = async (): Promise<void> => (await invoke<string[]>('library_take_links')).forEach((url) => on.link(url));
      await window.listen('onemark://link', () => void takeLinks());
      await takeLinks();
    },
  };
}
