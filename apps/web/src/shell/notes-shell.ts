/**
 * Notes shell (onemark-4mr.9, ADR-0025): sidebar library + quick-open
 * palette + tab-session persistence, composed around the SAME shared core
 * (engine, renderer, StorageProvider, workspace editor) that the Viewer
 * shell uses. The shell owns no rendering code — it only adds chrome and
 * drives the workspace API.
 *
 * This module is dynamically imported by the entry (onemark-4mr.9): the
 * Viewer entry keeps its 2 MB initial-payload budget because none of this
 * rides the initial chunk graph.
 */

import { MODE_CONFIGS, type KV } from './mode.js';
import { GFM_OPTIONS, walk, type MarkdownEngine, type MarkdownNode } from '@onemark/engine';
import { loadSettings, saveSettings, type Settings } from './settings.js';
import { createTreeView, type TreeViewHandle } from './tree-view.js';
import type { TreeStorageProvider } from './tree-types.js';
import type { DocumentRef, LibraryStore, StorageProvider, WorkspaceStore, OpfsDirectoryHandle } from '@onemark/storage';
import { createWorkspacesSection } from './workspaces.js';
import { createLibrarySection } from './library-section.js';
import type { SaveState, SessionTab, Workspace } from '../workspace.js';

export const NOTES_SESSION_KEY = 'onemark.notes.session';

/** Status words of the save state (onemark-b97). A clean tab says nothing. */
const SAVE_STATE_TEXT: Record<SaveState, string> = {
  idle: '',
  pending: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Save failed',
};

/**
 * One action of the command palette (onemark-4mr.4). The entry injects the
 * toolbar's actions here, so every menu action is reachable by palette.
 */
export interface PaletteCommand {
  id: string;
  label: string;
  run(): void;
}

export interface NotesShellOptions {
  workspace: Workspace;
  storage: StorageProvider;
  /** Shell root: chrome mounts here and `data-mode` lands on it. */
  root: HTMLElement;
  /** App-metadata store (localStorage in the app; injected for tests). */
  kv: KV;
  /** Wired by the entry: flips the shell back to Viewer. */
  onSwitchMode: () => void;
  /**
   * True when the entry fell back from OPFS to MemoryStorage
   * (onemark-4mr.11): the library is empty and persisting the tab session
   * would overwrite the saved one with []. The shell shows a visible notice
   * and refuses to write the session.
   */
  storageDegraded?: boolean;
  /** Palette actions beyond the shell's own (onemark-4mr.4). */
  commands?: PaletteCommand[];
  /**
   * Shared engine — the outline (onemark-4mr.6) parses the active tab with
   * the SAME engine the preview uses, so both agree on structure (ADR-0025
   * "one core serves both modes").
   */
  engine: MarkdownEngine;
  /** Outline re-parse debounce. Tests pass 0. Default 250 ms. */
  outlineDebounceMs?: number;
  /** Wired by the entry: applies a settings change to the app (onemark-4mr.7). */
  onSettingsChange?: (change: Partial<Settings>) => void;
  /**
   * Folder-tree provider (onemark-4mr.2, the storage-v2 contract). When
   * attached, the sidebar renders the virtualised tree instead of the flat
   * list; opening a file goes through the same workspace tabs.
   */
  tree?: TreeStorageProvider;
  /**
   * Workspaces (PRD v2 Library must #1, onemark-mw1): the persisted
   * workspace list plus the OPFS app tree its folders live in. Renders the
   * Workspaces section in the sidebar; attaching a workspace swaps the
   * sidebar tree to its provider.
   */
  workspaces?: { store: WorkspaceStore; opfsRoot: OpfsDirectoryHandle };
  /**
   * Library markers (PRD v2 Library must #3, onemark-g61.10, ADR-0031):
   * favourites, pins, and recents in app data, keyed by (workspace id,
   * path). Renders the Favourites and Recents sections and hands the store
   * to the tree, whose mutations keep the markers current.
   */
  library?: LibraryStore;
  /** Fired after tree mutations so the entry can refresh its own views. */
  onChanged?: () => void;
  /** Dev diagnostic (onemark-76u.5.3): the mount finished booting. */
  onMounted?: () => void;
  /** Dev diagnostic (onemark-76u.5.3): the mount's async stages. */
  onStage?: (stage: string) => void;
  /**
   * The tree provider serves real documents: opens go through `openInTab`
   * with a ref, so save-back and the per-document watch work (the desktop
   * tree, onemark-g61.11). Without it, opens stay display-only snapshots.
   */
  realTreeOpens?: boolean;
  /** A real document was opened; the entry arms its external-change watch. */
  onDocumentOpen?(ref: DocumentRef): void;
}

export interface NotesShellHandle {
  refreshLibrary(): Promise<void>;
  /**
   * Renders the sidebar tree for a folder provider that arrived after the
   * shell did (the desktop openFolder flow, onemark-g61.9). A second call
   * replaces the tree.
   */
  mountTree(tree: TreeStorageProvider): void;
  openPalette(): void;
  closePalette(): void;
  openSettings(): void;
  closeSettings(): void;
  destroy(): void;
}

export async function mountNotesShell(options: NotesShellOptions): Promise<NotesShellHandle> {
  const { workspace, storage, root, kv, onSwitchMode } = options;
  const storageDegraded = options.storageDegraded === true;
  // Composition follows the mode config: a shell without a library cannot
  // mount this chrome (onemark-4mr.9).
  if (!MODE_CONFIGS['notes'].library) {
    throw new Error('notes shell requires the notes mode config');
  }

  root.dataset['mode'] = 'notes';

  // ── Sidebar ────────────────────────────────────────────────────────────
  const sidebar = document.createElement('aside');
  sidebar.className = 'om-sidebar';
  const head = document.createElement('div');
  head.className = 'om-sidebar-head';
  const mark = document.createElement('span');
  mark.className = 'om-mark';
  mark.textContent = 'OM';
  mark.setAttribute('aria-hidden', 'true');
  const headLabel = document.createElement('span');
  headLabel.textContent = 'Library';
  head.append(mark, headLabel);
  const list = document.createElement('div');
  list.className = 'om-sidebar-list';
  list.setAttribute('role', 'list');
  const empty = document.createElement('div');
  empty.className = 'om-sidebar-empty';
  empty.hidden = true;
  empty.textContent = 'No documents yet. Drop a .md file or paste markdown to begin.';
  // onemark-4mr.11: a degraded (memory) store must be visible, or the empty
  // library reads as "my files are gone" and the session gets overwritten.
  sidebar.append(head);
  if (storageDegraded) {
    const storageNotice = document.createElement('div');
    storageNotice.className = 'om-storage-notice';
    storageNotice.setAttribute('role', 'status');
    storageNotice.textContent =
      'Storage fell back to memory: your saved library and tabs are unavailable in this session, and changes will not be kept.';
    sidebar.append(storageNotice);
  }
  sidebar.append(list, empty);
  root.append(sidebar);

  // ── Workspaces (PRD v2 Library must #1, onemark-mw1): named folders in
  //    the app tree, listed above the tree, restored from the store at
  //    mount. Attaching one swaps the sidebar tree to its provider. ──────
  if (options.workspaces) {
    const section = createWorkspacesSection({
      store: options.workspaces.store,
      opfsRoot: options.workspaces.opfsRoot,
      onAttach: (provider, ws) => {
        workspaceId = ws.id;
        mountTree(provider);
      },
    });
    section.el.classList.add('om-workspaces-in-sidebar');
    sidebar.insertBefore(section.el, list);
  }

  // ── Library markers (PRD v2 Library must #3, onemark-g61.10, ADR-0031):
  //    Favourites and Recents above the document list; the same store
  //    drives the tree's pin order. Every open records a recent. ─────────
  let workspaceId = 'root';
  let activeTree: TreeStorageProvider | undefined;
  let librarySection: ReturnType<typeof createLibrarySection> | undefined;
  if (options.library) {
    librarySection = createLibrarySection({
      store: options.library,
      workspaceId: () => workspaceId,
      onOpen: (path) => void openStorePath(path),
    });
    sidebar.insertBefore(librarySection.el, list);
  }

  /** Records an open for the recents list and refreshes the sections. */
  async function recordOpen(path: string): Promise<void> {
    if (!options.library) return;
    await options.library.markOpened(workspaceId, path);
    await librarySection?.refresh();
  }

  /** Opens a store path (library row) through the active provider. */
  async function openStorePath(path: string): Promise<void> {
    const name = path.split('/').pop() ?? path;
    const ref: DocumentRef = { id: path, name, path, size: 0, modifiedAt: 0 };
    const content = activeTree ? await activeTree.read(ref) : await storage.read(ref);
    await workspace.openSnapshot(ref, content);
    await recordOpen(path);
    options.onChanged?.();
  }

  // ── Folder tree (onemark-4mr.2): rendered when a TreeStorageProvider is
  //    mounted (initial option or a workspace attach). The flat list stays
  //    for plain providers. ─────────────────────────────────────────────
  let treeHandle: TreeViewHandle | undefined;
  function mountTree(tree: TreeStorageProvider): void {
    list.hidden = true;
    empty.hidden = true;
    activeTree = tree;
    let treeContainer = sidebar.querySelector<HTMLElement>('.om-tree-container');
    if (!treeContainer) {
      treeContainer = document.createElement('div');
      treeContainer.className = 'om-tree-container';
      sidebar.append(treeContainer);
    }
    treeHandle?.destroy();
    treeContainer.replaceChildren();
    treeHandle = createTreeView({
      tree,
      container: treeContainer,
      ...(options.library
        ? { library: { store: options.library, workspaceId: () => workspaceId } }
        : {}),
      onOpen: (entry) => {
        if (!options.realTreeOpens) {
          // Pre-merge (g61.4): the tree provider owns reads, so the tab
          // opens as a snapshot; save-back lands with the real provider.
          void tree
            .read(entry)
            .then((content) => workspace.openSnapshot({ ...entry, id: entry.path }, content))
            .then(() => recordOpen(entry.path))
            .then(() => options.onChanged?.());
          return;
        }
        // The provider is the real storage (onemark-g61.11): a real open
        // gives the tab its ref, so save-back and the watch work.
        void tree
          .stat(entry.path)
          .then((meta) => workspace.openInTab({ id: entry.path, name: entry.name, path: entry.path, size: meta.size, modifiedAt: meta.modifiedAt }))
          .then((summary) => {
            if (summary.refId) options.onDocumentOpen?.({ id: summary.refId, name: summary.title, path: entry.path, size: 0, modifiedAt: 0 });
          })
          .then(() => recordOpen(entry.path))
          .then(() => options.onChanged?.());
      },
      onChanged: () => {
        void refreshLibrary();
        options.onChanged?.();
      },
    });
    void treeHandle.refresh();
  }
  if (options.tree) {
    mountTree(options.tree);
  }

  // ── Outline (onemark-4mr.6): AST headings of the active tab. Clicking an
  //    entry puts the caret on the heading line and scrolls the preview. ──
  const outlineHead = document.createElement('div');
  outlineHead.className = 'om-sidebar-head';
  const outlineLabel = document.createElement('span');
  outlineLabel.textContent = 'Outline';
  outlineHead.append(outlineLabel);
  const outlineList = document.createElement('div');
  outlineList.className = 'om-outline-list';
  sidebar.append(outlineHead, outlineList);

  interface OutlineHeading {
    level: number;
    text: string;
    line: number;
  }
  let outline: OutlineHeading[] = [];
  let outlineTimer: ReturnType<typeof setTimeout> | undefined;
  let outlineSeq = 0;

  function headingText(node: MarkdownNode): string {
    let out = '';
    walk(node, (n) => {
      if (n.type === 'text' && n.literal) out += n.literal;
    });
    return out;
  }

  async function refreshOutline(): Promise<void> {
    const seq = ++outlineSeq;
    const active = workspace.tabs().find((tab) => tab.active);
    const text = active ? (workspace.tabState(active.id)?.text ?? '') : '';
    const headings: OutlineHeading[] = [];
    if (text.length > 0) {
      try {
        const ast = await options.engine.parse(text, GFM_OPTIONS);
        walk(ast, (node) => {
          if (node.type !== 'heading') return;
          headings.push({
            level: typeof node.attrs?.['level'] === 'number' ? (node.attrs['level'] as number) : 1,
            text: headingText(node),
            line: node.position?.start.line ?? 0,
          });
        });
      } catch {
        // Parse failure leaves the outline empty; the editor keeps working.
      }
    }
    if (seq !== outlineSeq) return; // a newer refresh superseded this one
    outline = headings;
    outlineList.replaceChildren(
      ...outline.map((heading, index) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = `om-outline-item om-outline-item--l${heading.level}`;
        item.textContent = heading.text;
        item.dataset['line'] = String(heading.line);
        item.addEventListener('click', () => {
          const current = workspace.tabs().find((tab) => tab.active);
          if (current) workspace.scrollToLine(current.id, heading.line);
          // jsdom (and old webviews) lack scrollIntoView; the caret move above
          // already happened, the preview scroll is an enhancement.
          const target = workspace.previewHeadingElements()[index];
          if (typeof target?.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
        });
        return item;
      }),
    );
  }

  function scheduleOutlineRefresh(): void {
    if (outlineTimer !== undefined) clearTimeout(outlineTimer);
    const delay = options.outlineDebounceMs ?? 250;
    if (delay === 0) {
      void refreshOutline();
      return;
    }
    outlineTimer = setTimeout(() => void refreshOutline(), delay);
  }

  // ── Status bar (onemark-4mr.6): word count, char count, reading time. ──
  const statusbar = document.createElement('div');
  statusbar.className = 'om-statusbar';
  const statusText = document.createElement('span');
  statusbar.append(statusText);

  // Save state of the active tab (onemark-b97). The visible words are silent
  // to assistive technology, because they change about once per second while
  // the user types; the live region speaks a failed write and its recovery.
  const saveText = document.createElement('span');
  saveText.className = 'om-save-state';
  saveText.dataset['state'] = 'idle';
  saveText.setAttribute('aria-hidden', 'true');
  const saveAnnouncement = document.createElement('span');
  saveAnnouncement.className = 'om-visually-hidden';
  saveAnnouncement.setAttribute('role', 'status');
  statusbar.append(saveText, saveAnnouncement);
  root.append(statusbar);

  // ── Formatting bar (onemark-4mr.8): phone Notes chrome above the status
  //    bar; every button drives the workspace's GFM insert seam. ──────────
  const formatbar = document.createElement('div');
  formatbar.className = 'om-formatbar';
  formatbar.hidden = true;
  const GFM_BUTTONS: Array<{ kind: 'bold' | 'italic' | 'code' | 'heading' | 'list' | 'quote'; label: string; title: string }> = [
    { kind: 'bold', label: 'B', title: 'Bold' },
    { kind: 'italic', label: 'I', title: 'Italic' },
    { kind: 'code', label: '</>', title: 'Code' },
    { kind: 'heading', label: 'H2', title: 'Heading' },
    { kind: 'list', label: '•', title: 'List' },
    { kind: 'quote', label: '❝', title: 'Quote' },
  ];
  for (const { kind, label, title } of GFM_BUTTONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'om-formatbar-item';
    button.textContent = label;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.addEventListener('click', () => workspace.insertGfm(kind));
    formatbar.append(button);
  }
  root.append(formatbar);

  function updateStatusbar(): void {
    const active = workspace.tabs().find((tab) => tab.active);
    const text = active ? (workspace.tabState(active.id)?.text ?? '') : '';
    const trimmed = text.trim();
    const words = trimmed === '' ? 0 : trimmed.split(/\s+/).length;
    const chars = text.length;
    const minutes = Math.max(1, Math.round(words / 200));
    statusText.textContent = `${words} words · ${chars} chars · ${minutes} min read`;

    const save = active?.saveState ?? 'idle';
    saveText.dataset['state'] = save;
    saveText.textContent = SAVE_STATE_TEXT[save];
    if (save === 'failed') saveAnnouncement.textContent = 'Save failed. Your text is still in this tab.';
    else if (save === 'saved' && saveAnnouncement.textContent !== '') saveAnnouncement.textContent = 'Saved.';
  }

  // ── Settings panel (onemark-4mr.7): theme, editor font, editor width,
  //    default mode, spellcheck. A change persists immediately (per-device
  //    app metadata) and is reported so the entry applies it. ─────────────
  const settingsPanel = document.createElement('div');
  settingsPanel.className = 'om-settings';
  settingsPanel.hidden = true;
  settingsPanel.setAttribute('role', 'dialog');
  settingsPanel.setAttribute('aria-label', 'Settings');
  settingsPanel.addEventListener('change', onChangeSettings);
  root.append(settingsPanel);

  function settingsRow(label: string, control: HTMLElement): HTMLElement {
    const row = document.createElement('div');
    row.className = 'om-settings-row';
    const head = document.createElement('div');
    head.className = 'om-settings-label';
    head.textContent = label;
    row.append(head, control);
    return row;
  }

  function radioGroup(
    name: string,
    values: Array<{ value: string; label: string }>,
    current: string,
  ): HTMLElement {
    const box = document.createElement('div');
    box.className = 'om-settings-options';
    for (const { value, label } of values) {
      const wrap = document.createElement('label');
      wrap.className = 'om-settings-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `om-setting-${name}`;
      input.value = value;
      input.checked = value === current;
      wrap.append(input, document.createTextNode(label));
      box.append(wrap);
    }
    return box;
  }

  function renderSettingsControls(current: Settings): void {
    settingsPanel.replaceChildren();
    const title = document.createElement('div');
    title.className = 'om-settings-title';
    title.textContent = 'Settings';
    const themeBox = radioGroup(
      'theme',
      [
        { value: 'system', label: 'System' },
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
      ],
      current.theme,
    );
    const fontBox = radioGroup(
      'font',
      [
        { value: 'system', label: 'System' },
        { value: 'serif', label: 'Serif' },
        { value: 'mono', label: 'Monospace' },
      ],
      current.editorFont,
    );
    const widthBox = radioGroup(
      'width',
      [
        { value: 'wide', label: 'Wide' },
        { value: 'comfortable', label: 'Comfortable' },
      ],
      current.editorWidth,
    );
    const modeBox = radioGroup(
      'defaultmode',
      [
        { value: 'viewer', label: 'Viewer' },
        { value: 'notes', label: 'Notes' },
      ],
      current.defaultMode,
    );
    const spell = document.createElement('label');
    spell.className = 'om-settings-option';
    const spellInput = document.createElement('input');
    spellInput.type = 'checkbox';
    spellInput.name = 'om-setting-spellcheck';
    spellInput.checked = current.spellcheck;
    spell.append(spellInput, document.createTextNode('Enable spellcheck'));
    // Live-view marker style (Q1, answered 2026-12-18: both ship; the author
    // picks per session — ADR-0027's "one mechanism, a setting" decision).
    const liveBox = radioGroup(
      'livestyle',
      [
        { value: 'element', label: 'Obsidian (element under cursor)' },
        { value: 'block', label: 'Typora (whole line)' },
      ],
      current.liveStyle,
    );
    settingsPanel.append(
      title,
      settingsRow('Theme', themeBox),
      settingsRow('Editor font', fontBox),
      settingsRow('Editor width', widthBox),
      settingsRow('Default mode', modeBox),
      settingsRow('Spellcheck', spell),
      settingsRow('Live view style', liveBox),
    );
  }

  function onChangeSettings(e: Event): void {
    const target = e.target as HTMLInputElement;
    const change: Partial<Settings> = {};
    if (target.name === 'om-setting-theme' && target.checked) change.theme = target.value as Settings['theme'];
    if (target.name === 'om-setting-font') change.editorFont = target.value as Settings['editorFont'];
    if (target.name === 'om-setting-width') change.editorWidth = target.value as Settings['editorWidth'];
    if (target.name === 'om-setting-defaultmode' && target.checked)
      change.defaultMode = target.value as Settings['defaultMode'];
    if (target.name === 'om-setting-spellcheck') change.spellcheck = target.checked;
    if (target.name === 'om-setting-livestyle' && target.checked)
      change.liveStyle = target.value as Settings['liveStyle'];
    if (Object.keys(change).length === 0) return;
    const merged = saveSettings(kv, change);
    options.onSettingsChange?.(change);
    renderSettingsControls(merged);
  }

  function openSettings(): void {
    renderSettingsControls(loadSettings(kv));
    settingsPanel.hidden = false;
  }

  function closeSettings(): void {
    settingsPanel.hidden = true;
  }

  let library: DocumentRef[] = [];

  async function refreshLibrary(): Promise<void> {
    library = (await storage.list()).sort((a, b) => a.name.localeCompare(b.name));
    list.replaceChildren(
      ...library.map((ref) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'om-sidebar-item';
        item.setAttribute('role', 'listitem');
        item.textContent = ref.name;
        item.addEventListener('click', () => {
          void workspace.openInTab(ref).then(() => recordOpen(ref.path));
        });
        return item;
      }),
    );
    empty.hidden = library.length > 0;
    await librarySection?.refresh();
  }

  // ── Quick-open palette (onemark-4mr.10: palette command carries the
  //    mode switch; Cmd+P lists the library) ─────────────────────────────
  const palette = document.createElement('div');
  palette.className = 'om-palette';
  palette.hidden = true;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'om-palette-input';
  input.placeholder = 'Quick open: type a file name';
  input.setAttribute('aria-label', 'Quick open');
  const rowsBox = document.createElement('div');
  rowsBox.className = 'om-palette-list';
  palette.append(input, rowsBox);
  root.append(palette);

  let rows: HTMLButtonElement[] = [];
  let activeRow = 0;
  let paletteMode: 'files' | 'commands' = 'files';

  function highlightActive(): void {
    rows.forEach((row, index) => {
      row.classList.toggle('om-palette-item--active', index === activeRow);
    });
  }

  function activateRow(row: HTMLButtonElement | undefined): void {
    row?.click();
    closePalette();
  }

  function commandRow(command: PaletteCommand): HTMLButtonElement {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'om-palette-item om-palette-command';
    row.textContent = command.label;
    row.addEventListener('click', () => {
      closePalette();
      command.run();
    });
    return row;
  }

  function renderRows(): void {
    const query = input.value.trim().toLowerCase();
    if (paletteMode === 'commands') {
      // onemark-4mr.4: the shell's own switch plus the entry-injected menu
      // actions, filtered by label.
      const all: PaletteCommand[] = [
        { id: 'switch-mode', label: 'Switch to Viewer mode', run: onSwitchMode },
        ...(options.commands ?? []),
      ];
      rows = all
        .filter((command) => command.label.toLowerCase().includes(query))
        .map(commandRow);
    } else {
      const files = library.filter((ref) => ref.name.toLowerCase().includes(query));
      rows = [
        commandRow({ id: 'switch-mode', label: 'Switch to Viewer mode', run: onSwitchMode }),
        ...files.map((ref) => {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'om-palette-item';
          row.textContent = ref.name;
          row.addEventListener('click', () => {
            void workspace.openInTab(ref).then(() => recordOpen(ref.path));
          });
          return row;
        }),
      ];
    }
    activeRow = 0;
    rowsBox.replaceChildren(...rows);
    highlightActive();
  }

  function showPalette(mode: 'files' | 'commands'): void {
    if (!MODE_CONFIGS['notes'].quickOpen) return;
    paletteMode = mode;
    input.value = '';
    renderRows();
    palette.hidden = false;
    input.focus();
  }

  function closePalette(): void {
    palette.hidden = true;
  }

  function onKeydown(e: KeyboardEvent): void {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      // Cmd/Ctrl+P: files. Adding Shift: commands. Pressing the other
      // shortcut while open switches views instead of closing.
      const next: 'files' | 'commands' = e.shiftKey ? 'commands' : 'files';
      if (palette.hidden) showPalette(next);
      else if (paletteMode === next) closePalette();
      else showPalette(next);
      return;
    }
    if (e.key === 'Escape' && !settingsPanel.hidden) {
      e.preventDefault();
      closeSettings();
      return;
    }
    if (palette.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closePalette();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeRow = Math.min(activeRow + 1, rows.length - 1);
      highlightActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeRow = Math.max(activeRow - 1, 0);
      highlightActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      activateRow(rows[activeRow]);
    }
  }

  input.addEventListener('input', renderRows);
  document.addEventListener('keydown', onKeydown);

  // ── Tab session (onemark-4mr.3 restore; app metadata, Notes only) ──────
  function persistSession(): void {
    // onemark-4mr.11: a degraded store starts empty, so persisting here
    // would overwrite the saved session with []. Refuse while degraded.
    if (storageDegraded) return;
    kv.setItem(NOTES_SESSION_KEY, JSON.stringify(workspace.exportSession()));
  }

  async function restoreSession(): Promise<void> {
    const raw = kv.getItem(NOTES_SESSION_KEY);
    if (!raw) return;
    let entries: SessionTab[];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      entries = parsed.filter(
        (entry): entry is SessionTab =>
          typeof entry === 'object' &&
          entry !== null &&
          typeof (entry as SessionTab).name === 'string' &&
          typeof (entry as SessionTab).path === 'string',
      );
    } catch {
      return; // corrupt blob: start fresh, never block boot
    }
    await workspace.restoreSession(entries);
  }

  const unbindSession = workspace.onTabsChanged(() => {
    persistSession();
    scheduleOutlineRefresh();
    updateStatusbar();
  });

  options.onStage?.('restore-session-start');
  await restoreSession();
  options.onStage?.('restore-session-done');
  await refreshLibrary();
  options.onStage?.('refresh-library-done');
  persistSession();
  scheduleOutlineRefresh();
  updateStatusbar();
  options.onMounted?.();

  return {
    refreshLibrary,
    mountTree: (tree) => mountTree(tree),
    openPalette: () => showPalette('files'),
    closePalette,
    openSettings,
    closeSettings,
    destroy(): void {
      unbindSession();
      if (outlineTimer !== undefined) clearTimeout(outlineTimer);
      document.removeEventListener('keydown', onKeydown);
      sidebar.remove();
      palette.remove();
      settingsPanel.remove();
      statusbar.remove();
      formatbar.remove();
      treeHandle?.destroy();
      delete root.dataset['mode'];
    },
  };
}
