import '@onemark/design-tokens/css/tokens.css';
import './styles.css';

import { loadWebEngine } from '@onemark/engine';
import { createSyntaxHighlighter } from '@onemark/renderer';
import { MemoryStorage, OpfsStorage, openOpfsRoot, type StorageProvider } from '@onemark/storage';

import { applyTheme, onSystemThemeChange, type ThemeChoice } from './theme.js';
import { createWorkspace } from './workspace.js';
import { startWorkerEngine, type WorkerEngine } from './worker-engine.js';
import { TauriFolderStorage, type FolderAdapter } from './tauri-folder-storage.js';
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

/** Browser KV (app metadata). Notes writes it; Viewer never does (ADR-0025). */
const kv: KV = {
  getItem: (key) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(key)),
  setItem: (key, value) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  },
  removeItem: (key) => {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  },
};

async function pickStorage(): Promise<{ storage: StorageProvider; degraded: boolean }> {
  if (IN_TAURI) {
    // Desktop shell: a real folder on disk (tasks 2.3–2.4). The Tauri plugin
    // APIs are dynamically imported so the web build never pulls them.
    const [dialog, fs] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const adapter: FolderAdapter = {
      pickFolder: async () => {
        const picked = await dialog.open({ directory: true, multiple: false, title: 'Open a folder' });
        return typeof picked === 'string' ? picked : null;
      },
      readDir: async (path) =>
        (await fs.readDir(path))
          .filter((entry) => entry.isFile)
          .map((entry) => entry.name),
      exists: (path) => fs.exists(path),
      stat: async (path) => {
        const s = await fs.stat(path);
        return {
          size: Number(s.size),
          modifiedAt: s.mtime ? s.mtime.getTime() : 0,
        };
      },
      readTextFile: (path) => fs.readTextFile(path),
      writeTextFile: (path, contents) => fs.writeTextFile(path, contents),
      remove: (path) => fs.remove(path),
      kvGet: async (key) => kv.getItem(key),
      kvSet: async (key, value) => kv.setItem(key, value),
    };
    return { storage: new TauriFolderStorage(adapter), degraded: false };
  }
  try {
    return { storage: new OpfsStorage(await openOpfsRoot()), degraded: false };
  } catch {
    // No OPFS (non-secure context, old browser, transient Quota failure):
    // memory keeps the app usable for the session. onemark-4mr.11: the
    // fallback is reported, and the Notes shell refuses to overwrite the
    // saved tab session from an empty store.
    return { storage: new MemoryStorage(), degraded: true };
  }
}

async function boot(): Promise<void> {
  const [engine, highlighter, picked] = await Promise.all([
    startWorkerEngine(() =>
      new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' }),
    ),
    createSyntaxHighlighter(),
    pickStorage(),
    loadWebEngine().catch(() => undefined), // warm the direct build for worker fallback
  ]);
  const { storage, degraded: storageDegraded } = picked;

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
    if (storage.capabilities.canWatch && typeof (storage as TauriFolderStorage).watch === 'function') {
      unwatchExternal = await (storage as TauriFolderStorage).watch(ref, () => {
        if (!workspace.isDirty()) void workspace.openDocument(ref);
      });
    }
  }

  if (openFolderButton instanceof HTMLButtonElement) {
    openFolderButton.hidden = !storage.capabilities.canOpenFolder;
    openFolderButton.addEventListener('click', () => {
      void (storage as TauriFolderStorage).openFolder();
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
  const workspace = createWorkspace({ engine, container, storage, renderHtml });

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
  }

  document.getElementById('save-button')?.addEventListener('click', () => void workspace.save());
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
        run: () => (storage as TauriFolderStorage).openFolder(),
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
      notesHandle = await mountNotesShell({
        workspace,
        storage,
        root: document.body,
        kv,
        engine,
        storageDegraded,
        // onemark-4mr.4: every toolbar action is reachable by palette
        // (Cmd/Ctrl+Shift+P). The shell adds its own mode-switch command.
        commands: paletteCommands(),
        onSwitchMode: () => void setMode('viewer', { persist: true }),
        onSettingsChange: () => applySettings(loadSettings(kv)),
      });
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
        if (storage.capabilities.canOpenFolder) void (storage as TauriFolderStorage).openFolder();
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
  await setMode(mode);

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
