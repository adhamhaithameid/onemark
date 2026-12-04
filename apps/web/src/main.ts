import './styles.css';

import { loadWebEngine } from '@onemark/engine';
import { createSyntaxHighlighter } from '@onemark/renderer';
import { AtomicStorageProvider, MemoryJournalStore, MemoryStorage, OpfsStorage, openOpfsRoot, type JournalStore, type TreeStorageProvider } from '@onemark/storage';

import { applyTheme, onSystemThemeChange, type ThemeChoice } from './theme.js';
import { createWorkspace } from './workspace.js';
import { startWorkerEngine, type WorkerEngine } from './worker-engine.js';
import { createAppDataJournal, createDesktopAdapter } from './tauri-folder-tree-adapter.js';
import type { TauriFolderTree } from './tauri-folder-tree.js';

const THEME_CYCLE: ThemeChoice[] = ['system', 'light', 'dark'];

/** True only inside the Tauri shell (M2 desktop build). */
const IN_TAURI = '__TAURI_INTERNALS__' in window;

/**
 * The storage the workspace sees: the chosen provider wrapped for atomic
 * saves (onemark-76u.5) — write temp, then rename, journal in app data on
 * desktop (memory journal on web, where a crash-recovery relaunch still
 * needs a persisted journal; recorded follow-up). The desktop-only calls
 * (watch, openFolder) go through the wrapped provider directly, so the
 * wrapper's v1 surface stays clean.
 */
async function pickStorage(): Promise<{
  storage: AtomicStorageProvider;
  desktop: TauriFolderTree | undefined;
}> {
  let inner: TreeStorageProvider;
  let desktop: TauriFolderTree | undefined;
  let journal: JournalStore;
  if (IN_TAURI) {
    // Desktop shell: the v2 recursive folder tree (onemark-g61.9), replacing
    // the flat v1 provider. The adapter maps onto the fs plugin and the four
    // Rust commands; everything Tauri is dynamically imported so the web
    // build never pulls it. The v1 document surface (list/read/put/watch)
    // is unchanged — the Viewer path is untouched.
    const adapter = await createDesktopAdapter();
    const { TauriFolderTree } = await import('./tauri-folder-tree.js');
    desktop = new TauriFolderTree(adapter);
    inner = desktop;
    journal = createAppDataJournal();
  } else {
    try {
      inner = new OpfsStorage(await openOpfsRoot());
    } catch {
      // No OPFS (non-secure context, old browser): memory keeps the app usable
      // for the session; persistence returns with a fallback store if ever needed.
      inner = new MemoryStorage();
    }
    journal = new MemoryJournalStore();
  }
  return { storage: new AtomicStorageProvider(inner, journal), desktop };
}

async function boot(): Promise<void> {
  const [engine, highlighter, { storage, desktop }] = await Promise.all([
    startWorkerEngine(() =>
      new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' }),
    ),
    createSyntaxHighlighter(),
    pickStorage(),
    loadWebEngine().catch(() => undefined), // warm the direct build for worker fallback
  ]);

  // Crash recovery (onemark-76u.5): replay the journal once at boot, so a
  // draft caught between write and rename lands in its document. A corrupt
  // or unwritable journal must not block the app.
  try {
    const recovered = await storage.recoverDrafts();
    if (recovered.recovered.length > 0) {
      console.info(`OneMark: recovered ${recovered.recovered.length} draft(s): ${recovered.recovered.join(', ')}`);
    }
  } catch (error) {
    console.warn('OneMark: draft recovery failed', error);
  }

  const container = document.getElementById('app') as HTMLElement;

  // Desktop-only affordance: folder open (tasks 2.3–2.4). Hidden on web.
  const openFolderButton = document.getElementById('open-folder-button');
  let unwatchExternal: (() => void) | undefined;

  async function openAndWatch(ref: import('@onemark/storage').DocumentRef): Promise<void> {
    // Re-arm the watcher per document (task 2.6): external changes (e.g. a
    // git pull in another terminal) reload the doc when there are no local
    // edits to lose.
    unwatchExternal?.();
    await workspace.openDocument(ref);
    // The watch surface is desktop-only and lives on the wrapped provider,
    // not on the atomic v1 wrapper. WatchCore (g61.9) coalesces bursts.
    if (desktop?.capabilities.canWatch) {
      unwatchExternal = await desktop.watch(ref, () => {
        if (!workspace.isDirty()) void workspace.openDocument(ref);
      });
    }
  }

  if (openFolderButton instanceof HTMLButtonElement) {
    openFolderButton.hidden = !storage.capabilities.canOpenFolder;
    openFolderButton.addEventListener('click', () => {
      void desktop?.openFolder();
    });
  }

  // Perf ladder rungs 1+2 (ADR-0019/0022): parse + render + highlight happen
  // in the worker as top-level blocks; the main thread sanitises the blocks
  // (chunked, linear) with its complete DOM (fail-closed) and hydrates math.
  // The highlighter stays on the main thread only for the token stylesheet.
  const renderHtml = (source: string, theme: 'light' | 'dark'): Promise<string[]> =>
    (engine as WorkerEngine).renderUnsafeBlocks(source, theme);

  // Asset paste (onemark-76u.7): web writes pasted images into an OPFS
  // assets/ folder; desktop writes into the opened folder — that wiring
  // ships with the desktop shell (until then, image paste is inert there).
  // No OPFS (non-secure context): the memory sink keeps the session usable.
  let assets: import('./assets.js').AssetSink | undefined;
  if (!IN_TAURI) {
    const { OpfsAssetSink, MemoryAssetSink } = await import('./assets.js');
    try {
      assets = new OpfsAssetSink();
    } catch {
      assets = new MemoryAssetSink();
    }
  }

  const workspace = createWorkspace({
    engine,
    container,
    storage,
    renderHtml,
    formatting: true,
    editing: true,
    ...(assets ? { assets } : {}),
  });

  // View switcher (onemark-76u.2): Read / Source / Split / Live, remembered
  // per document inside the workspace. The switch keeps the cursor and the
  // scroll position. When the two shells (Viewer/Notes) land, each offers the
  // subset its mode matrix row allows; this shared shell offers all four.
  const switcher = document.getElementById('view-switcher');
  if (switcher) {
    const buttons = [...switcher.querySelectorAll<HTMLButtonElement>('button[data-view]')];
    const sync = (): void => {
      const active = workspace.view();
      for (const b of buttons) {
        if (b.dataset['view'] === active) b.dataset['active'] = '';
        else delete b.dataset['active'];
      }
    };
    for (const b of buttons) {
      b.addEventListener('click', () => {
        workspace.setView(b.dataset['view'] as Parameters<typeof workspace.setView>[0]);
        sync();
      });
    }
    sync();
  }

  // Shiki token colours: the adapter emits theme-prefixed `.tk-*` classes, so
  // both sheets can live in one style node and only the rendered spans'
  // classes apply. Without this the highlighted code is unstyled.
  if (highlighter) {
    const style = document.createElement('style');
    style.id = 'shiki-tokens';
    style.textContent = `${highlighter.css('light')}\n${highlighter.css('dark')}`;
    document.head.appendChild(style);
  }

  workspace.setTheme('system');
  onSystemThemeChange(() => {
    const current = (document.getElementById('theme-button')?.dataset['choice'] as ThemeChoice) ?? 'system';
    applyTheme(document, current, matchMedia('(prefers-color-scheme: dark)').matches);
  });

  document.getElementById('save-button')?.addEventListener('click', () => void workspace.save());
  // Export (onemark-76u.9): standalone HTML download; PDF is the print dialog.
  document.getElementById('export-button')?.addEventListener('click', () => {
    void workspace.exportHtml().then((html) => {
      const blob = new Blob([html], { type: 'text/html' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${workspace.currentRef()?.name?.replace(/\.md$/i, '') ?? 'export'}.html`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
  });
  document.getElementById('print-button')?.addEventListener('click', () => workspace.print());
  const themeButton = document.getElementById('theme-button') as HTMLButtonElement;
  let choiceIndex = 0;
  themeButton.addEventListener('click', () => {
    choiceIndex = (choiceIndex + 1) % THEME_CYCLE.length;
    const choice = THEME_CYCLE[choiceIndex] as ThemeChoice;
    themeButton.dataset['choice'] = choice;
    themeButton.textContent = `Theme: ${choice}`;
    workspace.setTheme(choice);
  });
  themeButton.dataset['choice'] = 'system';

  // Task 1.17: drag & drop and paste bring documents into the store.
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    const content = await file.text();
    const { ref } = await storage.put({ name: file.name, content });
    await openAndWatch(ref);
  });
  document.addEventListener('paste', async (e) => {
    const text = e.clipboardData?.getData('text/plain');
    if (!text || !(e.target instanceof Element) || e.target.closest('.cm-editor')) return;
    const name = `pasted-${Date.now()}.md`;
    const { ref } = await storage.put({ name, content: text });
    await openAndWatch(ref);
  });

  window.addEventListener('beforeunload', (e) => {
    if (!workspace.isDirty()) return;
    e.preventDefault();
  });
}

void boot();
