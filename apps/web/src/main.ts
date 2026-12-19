import '@onemark/design-tokens/css/tokens.css';
import './styles.css';

import { loadWebEngine } from '@onemark/engine';
import { createSyntaxHighlighter } from '@onemark/renderer';
import { AtomicStorageProvider, IdbLibraryStore, IdbWorkspaceStore, MemoryJournalStore, MemoryStorage, OpfsStorage, openOpfsRoot, type JournalStore, type LibraryStore, type OpfsDirectoryHandle, type TreeStorageProvider, type WorkspaceStore } from '@onemark/storage';

import { applyTheme, onSystemThemeChange, type ThemeChoice } from './theme.js';
import { createWorkspace } from './workspace.js';
import { readHarnessOrError, runHarnessBootPhase, writeHarnessMarker } from './harness.js';
import { createExternalChangeWatch } from './external-change.js';
import { startWorkerEngine, type WorkerEngine } from './worker-engine.js';
import { createAppDataJournal, createDesktopAdapter } from './tauri-folder-tree-adapter.js';
import type { TauriFolderTree } from './tauri-folder-tree.js';
import {
  loadLastMode,
  otherMode,
  resolveLaunchMode,
  saveLastMode,
  type AppMode,
  type KV,
} from './shell/mode.js';
import { loadSettings, type Settings } from './shell/settings.js';
import { wireSwipeDrawer } from './shell/touch.js';
import { MENU_COMMANDS, detectPlatform, matchesShortcut } from './shell/shortcuts.js';
import type { NotesShellHandle, PaletteCommand } from './shell/notes-shell.js';

const THEME_CYCLE: ThemeChoice[] = ['system', 'light', 'dark'];

/** True only inside the Tauri shell (M2 desktop build). */
const IN_TAURI = '__TAURI_INTERNALS__' in window;

/** Browser KV (app metadata). Notes writes it; Viewer never does (ADR-0025).
 * On the shell this is replaced with the app-data KV (76u.5.3): WebKit's
 * localStorage deadlocks in the instance after a SIGKILL. */
let kv: KV = {
  getItem: (key) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(key)),
  setItem: (key, value) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  },
  removeItem: (key) => {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  },
};

/**
 * The storage the workspace sees: the chosen provider wrapped for atomic
 * saves (onemark-76u.5) — write temp, then rename, journal in app data on
 * desktop (memory journal on web, where a crash-recovery relaunch still
 * needs a persisted journal; recorded follow-up). The desktop-only calls
 * (watch, openFolder) go through the wrapped provider directly, so the
 * wrapper's v1 surface stays clean. `degraded` reports the OPFS fallback
 * (onemark-4mr.11): the Notes shell refuses to overwrite the saved tab
 * session from an empty store.
 */
async function pickStorage(): Promise<{
  storage: AtomicStorageProvider;
  desktop: TauriFolderTree | undefined;
  degraded: boolean;
}> {
  let inner: TreeStorageProvider;
  let desktop: TauriFolderTree | undefined;
  let journal: JournalStore;
  let degraded = false;
  if (IN_TAURI) {
    // Desktop shell: the v2 recursive folder tree (onemark-g61.9), replacing
    // the flat v1 provider. The adapter maps onto the fs plugin and the four
    // Rust commands; everything Tauri is dynamically imported so the web
    // build never pulls it. The v1 document surface (list/read/put/watch)
    // is unchanged — the Viewer path is untouched.
    const marker = async (stage: string): Promise<void> => {
      try {
        const { writeHarnessMarker } = await import('./harness.js');
        await writeHarnessMarker({ stage });
      } catch {
        // the harness channel is diagnostic only
      }
    };
    await marker('pick-storage-start');
    const adapter = await createDesktopAdapter();
    await marker('adapter-created');
    await marker('tree-import-start');
    const { TauriFolderTree } = await import('./tauri-folder-tree.js');
    await marker('tree-imported');
    desktop = new TauriFolderTree(adapter);
    await marker('tree-new');
    // The remembered folder reopens at boot ("Call once at boot"), so the
    // library and the Notes tree are there without a re-pick (onemark-g61.9).
    await desktop.restore();
    await marker('restored');
    inner = desktop;
    journal = createAppDataJournal();
  } else {
    try {
      inner = new OpfsStorage(await openOpfsRoot());
    } catch {
      // No OPFS (non-secure context, old browser, transient Quota failure):
      // memory keeps the app usable for the session. onemark-4mr.11: the
      // fallback is reported, and the Notes shell refuses to overwrite the
      // saved tab session from an empty store.
      inner = new MemoryStorage();
      degraded = true;
    }
    journal = new MemoryJournalStore();
  }
  return { storage: new AtomicStorageProvider(inner, journal), desktop, degraded };
}

async function boot(): Promise<void> {
  if (IN_TAURI) {
    try {
      const { writeHarnessMarker } = await import('./harness.js');
      await writeHarnessMarker({ stage: 'boot-start' });
    } catch {
      // the harness channel is diagnostic only
    }
  }
  // The shell KV reads/writes app data, never localStorage (76u.5.3):
  // WebKit's localStorage deadlocks in the instance after a SIGKILL.
  if (IN_TAURI) {
    try {
      const { appDataKV } = await import('./app-data-kv.js');
      kv = await appDataKV();
    } catch {
      // keep the localStorage fallback; boot continues
    }
  }

  // The harness config load happens FIRST: its command grants the fs
  // scope for the harness folder, which pickStorage's restore needs.
  const harnessLoad = await readHarnessOrError(IN_TAURI);
  const harness = harnessLoad.config;
  const [engine, highlighter, { storage, desktop, degraded: storageDegraded }] = await Promise.all([
    startWorkerEngine(() =>
      new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' }),
    ),
    createSyntaxHighlighter(),
    pickStorage(),
    loadWebEngine().catch(() => undefined), // warm the direct build for worker fallback
  ]);

  // The harness folder opens before the mode settles, so the Notes tree
  // mounts with it (the picker override answers the environment folder).
  if (harness) {
    if (harness.folder && desktop) await desktop.openFolder();
    await writeHarnessMarker({ stage: 'storage', folder: desktop?.currentRoot() ?? null });
  }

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

  // Phase 1.1 (onemark-mw1): the workspace list persists in IndexedDB and
  // its folders are named children of the OPFS app tree (web only; no OPFS,
  // no section — the degraded notice already covers that story).
  let workspacesSection: { store: WorkspaceStore; opfsRoot: OpfsDirectoryHandle } | undefined;
  if (!IN_TAURI) {
    try {
      const opfsRoot = await openOpfsRoot();
      workspacesSection = { store: await IdbWorkspaceStore.open(globalThis.indexedDB), opfsRoot };
    } catch {
      workspacesSection = undefined;
    }
  }

  // Library markers (onemark-g61.10, ADR-0031): IndexedDB app data, never a
  // sidecar in the user's folder. Without the store the sections do not
  // mount; the tree and the documents keep working.
  let libraryStore: LibraryStore | undefined;
  if (!IN_TAURI) {
    try {
      libraryStore = await IdbLibraryStore.open(globalThis.indexedDB);
    } catch {
      libraryStore = undefined;
    }
  }

  // Desktop-only affordance: folder open (tasks 2.3–2.4). Hidden on web.
  const openFolderButton = document.getElementById('open-folder-button');

  async function openAndWatch(ref: import('@onemark/storage').DocumentRef): Promise<void> {
    await workspace.openDocument(ref);
    externalChangeWatch.arm(ref);
  }

  if (openFolderButton instanceof HTMLButtonElement) {
    openFolderButton.hidden = !storage.capabilities.canOpenFolder;
    openFolderButton.addEventListener('click', async () => {
      if (!desktop) return;
      const opened = await desktop.openFolder();
      if (!opened) return;
      await notesHandle?.refreshLibrary();
      // The Notes tree reads the folder through the same provider.
      if (mode === 'notes') notesHandle?.mountTree(desktop);
    });
  }

  // Perf ladder rungs 1+2 (ADR-0019/0022): parse + render + highlight happen
  // in the worker as top-level blocks; the main thread sanitises the blocks
  // (chunked, linear) with its complete DOM (fail-closed) and hydrates math.
  // The highlighter stays on the main thread only for the token stylesheet.
  const renderHtml = (source: string, theme: 'light' | 'dark'): Promise<string[]> =>
    (engine as WorkerEngine).renderUnsafeBlocks(source, theme);

  // One shared core (onemark-4mr.9): this workspace instance serves BOTH
  // shells. A mode switch swaps chrome around it, so the open document, the
  // cursor and the scroll position survive every switch (onemark-4mr.10).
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
  // The external-change rule (onemark-g61.11, PRD v2 Writing): equal text is
  // our own autosave write — no reload, no prompt; a clean tab reloads, a
  // dirty tab asks. The watch surface is desktop-only and lives on the
  // wrapped provider; WatchCore (g61.9) coalesces bursts.
  const externalChangeWatch = createExternalChangeWatch(workspace, desktop);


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

  // ── Settings (onemark-4mr.7): loaded once at boot, applied, and re-applied
  // on every change from the Notes settings panel. ────────────────────────
  const settings = loadSettings(kv);
  function applySettings(current: Settings): void {
    document.body.dataset['editorFont'] = current.editorFont;
    document.body.dataset['editorWidth'] = current.editorWidth;
    workspace.setSpellcheck(current.spellcheck);
    themeButton.dataset['choice'] = current.theme;
    themeButton.textContent = `Theme: ${current.theme}`;
    workspace.setTheme(current.theme);
    // Q1 (answered 2026-12-18): the Live marker style is a setting —
    // 'element' is Obsidian-style, 'block' is Typora-style (ADR-0027).
    workspace.setLiveScope(current.liveStyle);
  }

  document.getElementById('save-button')?.addEventListener('click', () => void workspace.save());
  // Flush points of autosave (onemark-b97): a page that hides or unloads
  // writes at once what still waits for its quiet period.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void workspace.flushSaves();
  });
  window.addEventListener('pagehide', () => void workspace.flushSaves());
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
  themeButton.dataset['choice'] = settings.theme;
  applySettings(settings);
  onSystemThemeChange(() => {
    const current = (document.getElementById('theme-button')?.dataset['choice'] as ThemeChoice) ?? 'system';
    applyTheme(document, current, matchMedia('(prefers-color-scheme: dark)').matches);
  });

  // ── Command palette actions (onemark-4mr.4): the toolbar's menu, one
  // entry each, so every action is reachable from the keyboard. ──────────
  function paletteCommands(): PaletteCommand[] {
    const list: PaletteCommand[] = [
      { id: 'save', label: 'Save document', run: () => void workspace.save() },
      { id: 'theme', label: 'Toggle theme', run: () => themeButton.click() },
      { id: 'new-tab', label: 'New tab', run: () => workspace.newTab() },
      {
        id: 'library',
        label: 'Toggle library sidebar',
        run: () => document.body.classList.toggle('om-sidebar-open'),
      },
      { id: 'pane-source', label: 'Show source pane', run: () => setPane('split') },
      { id: 'pane-preview', label: 'Show preview pane', run: () => setPane('preview') },
    ];
    if (storage.capabilities.canOpenFolder) {
      list.push({
        id: 'open-folder',
        label: 'Open folder…',
        run: () => desktop?.openFolder(),
      });
    }
    return list;
  }

  // ── Mode architecture (onemark-4mr.9 + 4mr.10) ──────────────────────────
  const modeButton = document.getElementById('mode-button') as HTMLButtonElement;
  const settingsButton = document.getElementById('settings-button') as HTMLButtonElement;
  settingsButton.addEventListener('click', () => notesHandle?.openSettings());
  const drawerButton = document.getElementById('drawer-button');
  const paneSourceButton = document.getElementById('pane-source-button');
  const panePreviewButton = document.getElementById('pane-preview-button');

  let mode: AppMode = resolveLaunchMode({
    fileOpened: false,
    // Launch rule (decided 2026-11-15): no file resumes the last-used mode.
    // The settings default applies only when no mode was ever recorded.
    lastMode: loadLastMode(kv) ?? (settings.defaultMode === 'notes' ? 'notes' : undefined),
  });
  // The kill -9 harness launches straight into Notes (onemark-76u.5.2).
  if (harness?.mode === 'notes' || harness?.mode === 'viewer') mode = harness.mode;
  let notesHandle: NotesShellHandle | undefined;

  async function setMode(next: AppMode, opts?: { persist?: boolean }): Promise<void> {
    if (next === mode && document.body.dataset['mode'] === next) return;
    mode = next;
    // Leaving Notes tears the lazy chrome down; the session stays in the KV
    // store and restores on the next entry. The workspace is untouched, so
    // the document, cursor and scroll survive (the switch acceptance).
    if (next === 'viewer' && notesHandle) {
      notesHandle.destroy();
      notesHandle = undefined;
    }
    // Autosave (onemark-b97, PRD v2 Writing) belongs to Notes on every
    // platform: the desktop save replaces through rename_path_replace, so
    // the OS trash stays out of the save path (onemark-76u.5.1).
    workspace.setAutosave(next === 'notes');
    document.body.dataset['mode'] = next;
    document.body.classList.remove('om-sidebar-open');
    modeButton.textContent = `Mode: ${next === 'viewer' ? 'Viewer' : 'Notes'}`;
    // The settings panel is Notes chrome (app metadata; ADR-0025 matrix).
    settingsButton.hidden = next !== 'notes';
    // Only an explicit switch persists the choice (the launch rule reads it
    // back). The passive boot resolution writes nothing — the Viewer mode
    // itself stays metadata-free (ADR-0025 metadata rule).
    if (opts?.persist) saveLastMode(kv, next);
    if (next === 'notes' && !notesHandle) {
      // Lazy shell (onemark-4mr.9): the Notes composition is a dynamic
      // import, so the Viewer entry never carries its bytes.
      const { mountNotesShell } = await import('./shell/notes-shell.js');
      if (harness) await writeHarnessMarker({ stage: 'notes-shell-imported' });
      try {
        notesHandle = await mountNotesShell({
        workspace,
        storage,
        root: document.body,
        kv,
        engine,
        storageDegraded,
        // Phase 1.1 (onemark-mw1): the persisted workspace list + the OPFS
        // app tree its folders live in (web only; the desktop face reads
        // real folders through its own provider).
        ...(workspacesSection ? { workspaces: workspacesSection } : {}),
        // Phase 1.4 (onemark-g61.10): favourites, pins and recents in app
        // data; the sections and the tree pin order read from here.
        ...(libraryStore ? { library: libraryStore } : {}),
        // Phase 2.3 (onemark-g61.11): the desktop tree serves real
        // documents; every open arms its external-change watch.
        ...(IN_TAURI ? { realTreeOpens: true } : {}),
        ...(IN_TAURI ? { onDocumentOpen: (ref: import('@onemark/storage').DocumentRef) => externalChangeWatch.arm(ref) } : {}),
        // onemark-4mr.4: every toolbar action is reachable by palette
        // (Cmd/Ctrl+Shift+P). The shell adds its own mode-switch command.
        commands: paletteCommands(),
        onSwitchMode: () => void setMode('viewer', { persist: true }),
        onSettingsChange: () => applySettings(loadSettings(kv)),
        onDocumentOpen: (ref) => externalChangeWatch.arm(ref),
        ...(IN_TAURI ? { realTreeOpens: true } : {}),
        ...(harness
          ? {
              onMounted: () => {
                void writeHarnessMarker({ stage: 'notes-shell-mounted' });
              },
              onStage: (stage: string) => {
                void writeHarnessMarker({ stage });
              },
            }
          : {}),
      });
      if (harness) await writeHarnessMarker({ stage: 'notes-shell-mounted' });
      } catch (error) {
        if (harness) await writeHarnessMarker({ stage: 'mount-error', error: String(error).slice(0, 300) });
        throw error;
      }
      // The desktop tree is the restored or picked folder (onemark-g61.9);
      // web mounts a tree only through the Workspaces section.
      if (IN_TAURI && desktop?.currentRoot()) notesHandle.mountTree(desktop);
      if (harness) await writeHarnessMarker({ stage: 'tree-mounted', folder: desktop?.currentRoot() ?? null });
    }
  }

  modeButton.addEventListener('click', () => void setMode(otherMode(mode), { persist: true }));

  drawerButton?.addEventListener('click', () => {
    // Slides from under the toolbar; measured (not fixed) so a wrapped
    // phone toolbar still leaves the drawer fully visible.
    const sidebar = document.querySelector<HTMLElement>('.om-sidebar');
    const toolbar = document.querySelector<HTMLElement>('.onemark-toolbar');
    if (sidebar && toolbar) sidebar.style.top = `${toolbar.offsetHeight}px`;
    document.body.classList.toggle('om-sidebar-open');
  });

  // Touch drawers (onemark-4mr.8): edge-swipe opens the library, a leftward
  // swipe inside it closes. The gesture classifier is pure and tested.
  wireSwipeDrawer(document.body, () => document.body.classList.contains('om-sidebar-open'), (action) => {
    if (mode !== 'notes') return;
    document.body.classList.toggle('om-sidebar-open', action === 'open-drawer');
  });

  // ── Shortcut dispatch (onemark-4mr.5): one registry for web keydowns and
  // the native menu's `onemark://menu` events. quick-open/commands stay in
  // the Notes shell's own handler. ─────────────────────────────────────────
  const platform = detectPlatform();
  const FORMAT_KINDS = ['bold', 'italic', 'code', 'heading', 'list', 'quote'] as const;
  function runCommand(id: string): boolean {
    switch (id) {
      case 'save':
        void workspace.save();
        return true;
      case 'new-tab':
        workspace.newTab();
        return true;
      case 'toggle-theme':
        themeButton.click();
        return true;
      case 'show-source':
        setPane('split');
        return true;
      case 'show-preview':
        setPane('preview');
        return true;
      case 'open-folder':
        if (storage.capabilities.canOpenFolder) void desktop?.openFolder();
        return true;
      case 'quick-open':
      case 'commands':
        return false; // the Notes shell owns the palette keys
      default:
        if ((FORMAT_KINDS as readonly string[]).includes(id)) {
          workspace.insertGfm(id as (typeof FORMAT_KINDS)[number]);
          return true;
        }
        return false;
    }
  }
  document.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    for (const { id } of MENU_COMMANDS) {
      if (matchesShortcut(e, id, platform)) {
        if (runCommand(id)) e.preventDefault();
        return;
      }
    }
  });
  if (IN_TAURI) {
    // Native menu items (src-tauri) emit their command id; the webview runs
    // it through the same dispatch.
    const { listen } = await import('@tauri-apps/api/event');
    await listen<string>('onemark://menu', (event) => {
      runCommand(String(event.payload));
    });
  }

  function setPane(pane: 'split' | 'preview'): void {
    document.body.dataset['pane'] = pane;
    paneSourceButton?.setAttribute('aria-pressed', String(pane === 'split'));
    panePreviewButton?.setAttribute('aria-pressed', String(pane === 'preview'));
  }
  paneSourceButton?.addEventListener('click', () => setPane('split'));
  panePreviewButton?.addEventListener('click', () => setPane('preview'));
  setPane('split');

  // Boot state: the launch rule is applied once the storage pick resolves.
  if (harness) await writeHarnessMarker({ stage: 'before-setmode', wanted: mode });
  await setMode(mode);
  if (harness) await writeHarnessMarker({ stage: 'after-setmode', mode });

  // The headless kill -9 harness (onemark-76u.5.2): the app drives its own
  // scenario, phase by phase; the outer script only launches, kills at the
  // ready marker, and asserts.
  await runHarnessBootPhase({
    harness,
    load: harnessLoad,
    insideShell: IN_TAURI,
    isDev: import.meta.env.DEV === true,
    workspace,
    storage,
    openFolder: async () => {
      if (desktop) await desktop.openFolder();
    },
  });

  // Task 1.17: drag & drop and paste bring documents into the store. The
  // launch rule (DECIDED 2026-11-15): a file opened by drag-and-drop starts
  // in Viewer mode.
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    const content = await file.text();
    const { ref } = await storage.put({ name: file.name, content });
    await setMode('viewer');
    await openAndWatch(ref);
    await notesHandle?.refreshLibrary();
  });
  document.addEventListener('paste', async (e) => {
    const text = e.clipboardData?.getData('text/plain');
    if (!text || !(e.target instanceof Element) || e.target.closest('.cm-editor')) return;
    const name = `pasted-${Date.now()}.md`;
    const { ref } = await storage.put({ name, content: text });
    await setMode('viewer');
    await openAndWatch(ref);
    await notesHandle?.refreshLibrary();
  });

  window.addEventListener('beforeunload', (e) => {
    if (!workspace.isDirty()) return;
    e.preventDefault();
  });
}

void boot();
