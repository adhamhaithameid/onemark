/**
 * The app: one interface on every platform (ADR-0036). Three columns on a
 * wide window (library, notes, note), two on a tablet, one on a phone. A
 * note has two states: Read, which renders it as GitHub does, and Edit.
 *
 * This module owns the state and connects the parts. The parts render what
 * they get and report what the user did.
 */
import type { MarkdownEngine } from '@onemark/engine';
import type { AtomicStorageProvider, LibraryStore, TreeStorageProvider } from '@onemark/storage';

import { createCanvasSaver } from '../canvas/canvas-saver.js';
import { EMPTY_CANVAS, moveFiles, parseCanvas, serialiseCanvas, type Canvas } from '../canvas/canvas-file.js';
import type { CanvasView } from '../canvas/canvas-view.js';
import { changeTag, describeEdits, repairLinks, type EditResult } from '../library-edits.js';
import { noteEditor } from '../note-editor.js';
import { tableTools } from '../table-tools.js';
import { DAILY_FOLDER, DAILY_TEMPLATE, fillTemplate, isoDate, TEMPLATE_FOLDER } from '../templates.js';
import { foldAll, unfoldAll, writingAids } from '../writing-aids.js';
import type { AppLink } from '../app-links.js';
import { hasDictation, joinSpoken } from '../dictation.js';
import { openLink } from '../link-policy.js';
import { QUICK_FOLDER, quickNoteName, readQuickNote, writeQuickNote, type QuickColour } from '../quick-notes.js';
import { suggestions } from '../suggestions.js';
import { createWordModel, type WordModel } from '../word-model.js';
import { buildExport, EXPORT_FORMATS } from '../export/index.js';
import { createTrash, type Trash } from '../trash.js';
import { newPictures } from '../plugins/new-pictures.js';
import { noteFolders } from '../note-folders.js';
import { createPlugins, type PluginApp, type PluginHostOptions, type Plugins } from '../plugins/plugin-host.js';
import { isNotePath, type NoteIndex, type NoteOverview, type NoteQuery, type NoteRow } from '../note-index.js';
import { createNotePreview, resolveRelative, scrollToHeading, toggleTask, type NotePreview } from '../note-preview.js';
import { replaceText } from '../replace-text.js';
import { createWorkspace, type DocumentView, type SaveState, type SessionTab, type Workspace } from '../workspace.js';
import { el, iconButton, segmented, setLabel } from './dom.js';
import { openGraph } from './graph-view.js';
import { icon } from './icons.js';
import { createFindBar } from './find-bar.js';
import { createInfoPanel, type InfoPart } from './info-panel.js';
import { byPin, createNavigation, sameScope, scopeTitle, type Scope } from './navigation.js';
import { createNoteList } from './note-list.js';
import { attempt, chooseDialog, confirmDialog, openMenu, promptDialog, toast, type MenuItem } from './overlays.js';
import { noteEntry, openPalette, type PaletteEntry } from './palette.js';
import { createNavResizer } from './nav-resizer.js';
import { createOwnThemes, paintTheme } from './own-themes.js';
import { openQuickNotes, type QuickNoteFile, type QuickNotesView } from './quick-notes-view.js';
import { openThemesPanel } from './themes-panel.js';
import { createVoiceTyping } from './voice-typing.js';
import { openPluginPage, openPluginsPanel } from './plugins-panel.js';
import { openSettingsPanel } from './settings-panel.js';
import { createReadOnlyNotes } from './read-only.js';
import { fontFamily, loadSettings, nextTextSize, saveSettings, type KV, type Settings } from './settings.js';
import { MENU_COMMANDS, acceleratorFor, detectPlatform } from './shortcuts.js';
import { createTagMarks } from './tag-marks.js';
import { openTrashPanel } from './trash-panel.js';
import { wireColumnSwipe, wirePullDown, wireSwipeDrawer, wireTrackpadSwipe, wireTwoFingerSwipe } from './touch.js';
import { createVisits } from './visits.js';

/** One open library and everything the platform knows about it. */
export interface ExportedFile {
  name: string;
  bytes: Uint8Array;
}

export interface Library {
  /** Separates the pins and the session of this library from others. */
  id: string;
  name: string;
  tree: TreeStorageProvider;
  /** The same files with atomic saves. */
  storage: AtomicStorageProvider;
  index: NoteIndex;
  markers: LibraryStore;
  /** A URL for an image of the library. */
  image(path: string): Promise<string | null>;
  saveImage(path: string, bytes: Uint8Array): Promise<void>;
  /** Shows the last exported file in its folder. */
  showExport?(): Promise<void>;
  /** Gives files to the user. The answer is their folder, when there is one to name; null means cancelled. */
  exportFiles(files: ExportedFile[]): Promise<string | null>;
  /** Reports changes that other programs make. */
  watch?(onChange: (paths?: string[]) => void): Promise<() => void>;
  /** Tells other windows of the app that a file changed. */
  announce?(): void;
  /** Shows a note in a window of its own. Phones have one window. */
  openWindow?(path: string): Promise<void>;
  /** Set when this window shows one file only. */
  singleFile?: string;
  /** A warning about this storage, shown above the notes. */
  notice?: string;
  /** There is no place for notes yet: this makes one and opens it. */
  begin?(): Promise<void>;
}

export interface AppShellOptions {
  library: Library;
  kv: KV;
  engine: MarkdownEngine;
  renderHtml: (source: string, theme: 'light' | 'dark') => Promise<string[]>;
  /** Where the plugins are, and what runs one. */
  plugins?: Pick<PluginHostOptions, 'store' | 'start'>;
  /** What the library menu offers on this platform. */
  libraryMenu(): MenuItem[];
}

export interface AppShell {
  workspace: Workspace;
  run(command: string): boolean;
  openNote(path: string): Promise<void>;
  importFiles(files: Iterable<File>): Promise<void>;
  importText(text: string): Promise<void>;
  /** An action from outside. With `save`, a quick note is saved at once; else its text waits for the user. */
  openLink(link: AppLink, how: { save: boolean }): Promise<void>;
  onSystemTheme(): void;
  destroy(): Promise<void>;
}

const SAVE_TEXT: Record<SaveState, string> = {
  idle: '',
  pending: 'Edited',
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Not saved',
};
const isCanvas = (path: string): boolean => /\.canvas$/i.test(path);
/** Notes here stay plain files, but no list and no search shows them. */
const ARCHIVE = 'Archive';
const isArchived = (path: string): boolean => path === ARCHIVE || path.startsWith(`${ARCHIVE}/`);
const UNTITLED = /^Untitled( \d+)?\.md$/;
const EMPTY_OVERVIEW: NoteOverview = { notes: 0, untagged: 0, openTasks: 0, tags: [] };

const baseName = (path: string): string => path.split('/').pop() as string;
/** What the first screen offers, from the menu of the library. */
const START_ACTIONS = ['Open folder…', 'Open file…', 'Add Markdown files…'];
const folderOf = (path: string): string => path.split('/').slice(0, -1).join('/');
const inFolder = (folder: string, name: string): string => (folder === '' ? name : `${folder}/${name}`);
const refOf = (path: string) => ({ id: path, name: baseName(path), path, size: 0, modifiedAt: 0 });

export function createAppShell(root: HTMLElement, options: AppShellOptions): AppShell {
  const { library, kv, engine } = options;
  const { tree, storage, index, markers } = library;
  const single = library.singleFile !== undefined;
  const platform = detectPlatform();

  let settings = loadSettings(kv);
  const ownThemes = createOwnThemes(kv);
  let scope: Scope = { kind: 'all' };
  let overview = EMPTY_OVERVIEW;
  let folders: string[] = [];
  let canvases: string[] = [];
  let hasArchive = false;
  /** Storage without a trash of the system: then the library has its own. */
  const trash = single || tree.capabilities.canTrash ? undefined : createTrash(tree);
  let trashed = 0;
  let pinned: ReadonlySet<string> = new Set();
  /** Goes up with each pin, so that an older answer cannot undo one. */
  let pinTurn = 0;
  /** The tab of the last plain click: the next click replaces it. */
  let passing: string | undefined;
  const readOnly = createReadOnlyNotes(kv, library.id);
  /** Pinned tags and the workspace. */
  const tagMarks = createTagMarks(kv, library.id);
  let destroyed = false;
  let stopWatch: (() => void) | undefined;

  // ── Note header ─────────────────────────────────────────────────────────
  const place = el('span', 'om-place');
  place.dir = 'auto';
  const saveState = el('span', 'om-save-state');
  const announcer = el('span', 'om-visually-hidden');
  announcer.setAttribute('role', 'alert');
  // One switch for one question: what is on the screen?
  const viewSwitch = segmented<'read' | 'edit' | 'split'>(
    'View',
    [
      { value: 'read', label: 'Read' },
      { value: 'edit', label: 'Edit' },
      { value: 'split', label: 'Side by side' },
    ],
    (value) => {
      if (value === 'read') setEditing(false);
      else setEditor(value === 'split' ? 'split' : settings.editor === 'source' ? 'source' : 'live');
    },
  );
  const pinButton = iconButton('pin', 'Pin note', () => void togglePins([currentPath() ?? ''].filter(Boolean)));
  pinButton.classList.add('om-pin-button');
  const lockButton = iconButton('lock', 'This note is protected from changes', () => toggleReadOnly());
  lockButton.hidden = true;
  const infoButton = iconButton('info', 'About this note', () => change({ info: !settings.info }));
  const moreButton = iconButton('more', 'More actions', () => openMenu(moreButton, noteMenu()));
  const backButton = iconButton('back', 'Back to notes', () => void leaveNote());
  backButton.classList.add('om-back');
  const libraryToggle = iconButton('sidebar', 'Hide the library', () => run('toggle-library'));
  const listToggle = iconButton('noteList', 'Hide the note list', () => run('toggle-list'));
  for (const button of [libraryToggle, listToggle]) button.classList.add('om-columns-button');
  const header = el(
    'header',
    'om-note-head',
    backButton,
    libraryToggle,
    listToggle,
    place,
    saveState,
    announcer,
    el('span', 'om-spacer'),
    lockButton,
    viewSwitch.el,
    ...(single ? [] : [pinButton]),
    infoButton,
    moreButton,
  );

  /** Which groups and folders of the library are open. */
  const openGroupsKey = `onemark.sidebar.${library.id}`;
  function savedGroups(): string[] | undefined {
    try {
      const saved: unknown = JSON.parse(kv.getItem(openGroupsKey) ?? 'null');
      return Array.isArray(saved) ? saved.filter((key) => typeof key === 'string') : undefined;
    } catch {
      return undefined;
    }
  }

  // ── Columns ─────────────────────────────────────────────────────────────
  const navigation = createNavigation({
    onSelect: (next) => select(next),
    onFolderMenu: (path, x, y) => openMenu({ x, y }, folderMenu(path)),
    onTagMenu: (tag, x, y) => openMenu({ x, y }, tagMenu(tag)),
    onNewFolder: () => void newFolder(''),
    onOpenCanvas: (path) => void showCanvas(path),
    onCanvasMenu: (path, x, y) =>
      openMenu({ x, y }, [
        { label: 'Rename…', icon: 'compose', run: () => void askRename(path) },
        { label: 'Move to…', icon: 'folder', run: () => askMove([path]) },
        '-',
        { label: 'Delete', icon: 'trash', danger: true, run: () => void removeNotes([path]) },
      ]),
    onNewCanvas: () => void newCanvas(),
    onOpenTrash: () => void showTrash(),
    onDropNote: (path, folder) => void moveNotes([{ path, folder }]),
    onLeave: () => list.focusRow(),
    onToggle: (open) => kv.setItem(openGroupsKey, JSON.stringify(open)),
  }, savedGroups());
  const libraryName = el('span', '', library.name);
  const libraryButton = el('button', 'om-library-button', libraryName, icon('down'));
  libraryButton.type = 'button';
  libraryButton.title = 'Change library';
  libraryButton.addEventListener('click', () => openMenu(libraryButton, [...workspaceItems(), ...options.libraryMenu()]));
  const quickButton = el('button', 'om-nav-row', icon('quick'), el('span', 'om-nav-label', 'Quick notes'));
  quickButton.type = 'button';
  quickButton.addEventListener('click', () => run('quick-note'));
  const dailyButton = el('button', 'om-nav-row', icon('today'), el('span', 'om-nav-label', 'Daily note'));
  dailyButton.type = 'button';
  dailyButton.addEventListener('click', () => run('daily-note'));
  const graphButton = el('button', 'om-nav-row', icon('graph'), el('span', 'om-nav-label', 'Graph'));
  graphButton.type = 'button';
  graphButton.addEventListener('click', () => run('graph'));
  const settingsButton = el('button', 'om-nav-row', icon('settings'), el('span', 'om-nav-label', 'Settings'));
  settingsButton.type = 'button';
  settingsButton.addEventListener('click', () => run('settings'));
  const navEdge = createNavResizer((width, isDone) => {
    root.style.setProperty('--om-nav-width', `${width}px`);
    if (isDone) change({ navWidth: width });
  });
  const navColumn = el('aside', 'om-nav', el('header', 'om-nav-top', libraryButton), navigation.el, el('footer', '', quickButton, dailyButton, graphButton, settingsButton), navEdge.el);

  const list = createNoteList({
    onOpen: (path) => void openNote(path),
    onEdit: (path) => void openNote(path, { edit: true }),
    onPin: (paths) => void togglePins(paths),
    onDelete: (paths) => void removeNotes(paths),
    onMove: (paths) => askMove(paths),
    onArchive: (paths) => void archiveNotes(paths),
    onExport: (paths) => void exportNotes(paths),
    onLeave: (to) => (to === 'note' ? focusNote() : focusLibrary()),
    onMenu: (note, x, y) => openMenu({ x, y }, listMenu(note)),
    onSearch: () => void renderList(),
    onNew: () => void newNote(),
    onSort: (button) =>
      openMenu(button, [
        { label: 'Newest first', checked: settings.sort === 'modified', run: () => change({ sort: 'modified' }) },
        { label: 'By title', checked: settings.sort === 'title', run: () => change({ sort: 'title' }) },
      ]),
    onShowNavigation: () => run('toggle-library'),
  });
  if (library.notice) {
    const notice = el('p', 'om-notice', library.notice);
    notice.setAttribute('role', 'status');
    list.el.insertBefore(notice, list.el.querySelector('.om-list-scroll'));
  }

  const surface = el('div', 'om-surface');
  const startNew = el('button', 'om-button om-button--primary', 'New note');
  startNew.type = 'button';
  startNew.addEventListener('click', () => void newNote());
  const startActions = options
    .libraryMenu()
    .filter(({ label }) => START_ACTIONS.includes(label))
    .map(({ label, run: start }) => {
      const button = el('button', 'om-button', label);
      button.type = 'button';
      button.addEventListener('click', start);
      return button;
    });
  const nothing = el(
    'div',
    'om-nothing',
    el('h2', '', 'No note open'),
    el('p', '', 'Choose a note from the list, or start here. You can also drop Markdown files on this window.'),
    el('div', 'om-start-actions', startNew, ...startActions),
  );
  const info = createInfoPanel({
    engine,
    onOpen: (path) => void openNote(path),
    onHeading: (position, line) => {
      const tab = activeTab();
      if (tab && workspace.view() !== 'read') workspace.scrollToLine(tab.id, line);
      workspace.previewHeadingElements()[position]?.scrollIntoView({ block: 'start' });
    },
  });
  const note = el('main', 'om-note', header, el('div', 'om-note-body', surface, nothing, info.el));
  const scrim = el('div', 'om-scrim');
  scrim.addEventListener('click', () => toggleDrawer(false));
  root.replaceChildren(...(single ? [] : [navColumn, list.el]), note, scrim);
  root.classList.add('om-app');
  root.dataset['single'] = String(single);
  showColumn(single ? 'note' : 'list');

  // ── Workspace ───────────────────────────────────────────────────────────
  let preview: NotePreview | undefined;
  /** Learns the words of the user after the start; until then there are no suggestions. */
  let words: WordModel | undefined;
  const workspace = createWorkspace({
    engine,
    container: surface,
    storage,
    renderHtml: options.renderHtml,
    defaultView: 'read',
    formatting: true,
    editing: true,
    autosave: {},
    confirm: (message, action) => confirmDialog({ title: message, action }),
    onNewTab: () => void newNote(),
    onConflict: () => onDiskChange(),
    onRendered: (part) => preview?.enhance(part),
    extensions: [writingAids({ typewriter: () => settings.typewriter, done: () => setEditing(false) }), tableTools({ copy: (text, said) => copy(text, said), copyHtml: (markdown) => copyTableHtml(markdown) }), noteEditor({
      notes: (text) => index.query({ text, limit: 20 }),
      tags: async () => overview.tags.map((t) => t.tag),
      follow: (target, heading) => void follow(target, heading),
      openTag: (tag) => openTag(tag),
    }), suggestions((before) => (settings.suggest ? words?.suggest(before) : '') ?? '')],
    assets: {
      // `name` is `assets/<file>`, next to the note as GitHub expects.
      async put(name, data) {
        await library.saveImage(inFolder(folderOf(currentPath() ?? ''), name), data);
        return name;
      },
    },
  });
  const pane = surface.querySelector<HTMLElement>('.onemark-preview-pane') as HTMLElement;
  preview = createNotePreview(pane, {
    currentPath: () => currentPath() ?? '',
    resolve: (target, from) => index.resolve(target, from),
    image: (path) => library.image(path),
    openNote: (path, heading) => void openNote(path, heading === undefined ? {} : { heading }),
    createNote: (name) => void createLinked(name),
    openTag: (tag) => openTag(tag),
    note: (path) => tree.read(refOf(path)).catch(() => null),
    findFile: async (name) => {
      const wanted = name.toLowerCase();
      // Asked from the disk: the first page is drawn before the first read ends.
      return (await tree.listTree()).find((e) => e.kind === 'file' && e.name.toLowerCase() === wanted)?.path ?? null;
    },
    draw: (markdown, path, trail) => drawFrom(markdown, path, trail),
  });
  /** Draws a part of another note: its links and images start at that note. */
  const drawFrom = (markdown: string, path: string, trail: readonly string[]): Promise<HTMLElement> =>
    workspace.drawBlock(markdown, (part) => preview?.enhance(part, { path, trail }));
  pane.addEventListener('change', (e) => {
    // The boxes of an embed belong to another note.
    const boxes = [...pane.querySelectorAll('input[type="checkbox"]')].filter((box) => !box.closest('.om-embed'));
    const position = boxes.indexOf(e.target as Element);
    if (position < 0) return;
    if (!mayEdit()) {
      const box = e.target as HTMLInputElement;
      box.checked = !box.checked;
      return;
    }
    void toggleTask(engine, workspace.editor().state.doc.toString(), position).then((text) => {
      if (text !== null) workspace.setDocumentText(text);
    });
  });

  const findBar = createFindBar({
    pane,
    parts: () => workspace.findParts(),
    onClose: () => pane.focus({ preventScroll: true }),
  });
  surface.prepend(findBar.el);
  /** False when the key belongs to the browser. */
  function find(): boolean {
    if (currentPath() === undefined) return false;
    if (workspace.view() !== 'read') workspace.openFind();
    // The same key again gives the search of the browser.
    else if (findBar.hasFocus()) return false;
    else findBar.open();
    return true;
  }

  // The keyboard can scroll it, and the arrow keys can reach it.
  pane.tabIndex = 0;
  pane.setAttribute('role', 'region');
  pane.setAttribute('aria-label', 'Note text');
  function scrollNote(to: 'top' | 'bottom'): void {
    const target = workspace.view() === 'read' ? pane : workspace.editor().scrollDOM;
    target.scrollTo({ top: to === 'top' ? 0 : target.scrollHeight, behavior: 'smooth' });
  }

  const activeTab = () => workspace.tabs().find((tab) => tab.active);
  const currentPath = (): string | undefined => workspace.currentRef()?.path;

  // ── Views ───────────────────────────────────────────────────────────────
  /** False, and it says why, when the note is protected. */
  function mayEdit(): boolean {
    if (!readOnly.has(currentPath())) return true;
    toast('This note is protected from changes.', { label: 'Allow changes', run: () => toggleReadOnly() });
    return false;
  }
  function toggleReadOnly(): void {
    const path = currentPath();
    if (path === undefined) return;
    readOnly.toggle(path);
    if (readOnly.has(path) && workspace.view() !== 'read') setEditing(false);
    renderHeader();
    toast(readOnly.has(path) ? 'This note is protected from changes.' : 'You can change this note again.');
  }
  function setView(view: DocumentView): void {
    if (view !== 'read' && !mayEdit()) {
      renderHeader();
      return;
    }
    workspace.setView(view);
    renderHeader();
    if (view !== 'read') workspace.editor().focus();
  }
  function setEditing(on: boolean): void {
    if (!on) void settle(currentPath());
    setView(on ? settings.editor : 'read');
  }
  function setEditor(value: Settings['editor']): void {
    change({ editor: value });
    setView(value);
  }

  function change(patch: Partial<Settings>): void {
    settings = saveSettings(kv, patch);
    applySettings();
    if ('sort' in patch) void renderList();
    if ('info' in patch) void renderInfo();
    if (patch.suggest) void learnWords();
  }
  function applySettings(): void {
    root.dataset['font'] = settings.font;
    root.style.setProperty('--om-note-font', fontFamily(settings.fontName));
    root.dataset['width'] = settings.width;
    root.dataset['lines'] = settings.lineHeight;
    root.dataset['paragraphs'] = settings.paragraphs;
    root.style.setProperty('--om-note-size', `${settings.textSize}px`);
    root.dataset['typewriter'] = String(settings.typewriter);
    root.dataset['columns'] = settings.columns;
    root.dataset['info'] = String(settings.info);
    renderColumnButtons();
    infoButton.setAttribute('aria-pressed', String(settings.info));
    workspace.setSpellcheck(settings.spellcheck);
    workspace.setLiveScope(settings.liveStyle);
    root.style.setProperty('--om-nav-width', `${settings.navWidth}px`);
    navEdge.set(settings.navWidth);
    applyColours();
  }
  /** On the page and not on the app: menus and dialogs are beside the app. */
  function applyColours(): void {
    const page = document.documentElement;
    page.dataset['look'] = settings.look;
    const own = ownThemes.of(settings.palette);
    // A theme that is gone, for example on another device, gives GitHub's colours.
    workspace.setTheme(settings.theme, own ? 'own' : settings.palette.startsWith('own:') ? 'github' : settings.palette);
    paintTheme(page, own, page.dataset['theme'] === 'dark' ? 'dark' : 'light');
  }

  /** All three columns have room; below this the library is a drawer. */
  const isWide = (): boolean => typeof matchMedia !== 'function' || matchMedia('(min-width: 1100px)').matches;
  const hasLibrary = (): boolean => settings.columns === '3' || settings.columns === 'library';
  const hasList = (): boolean => settings.columns === '3' || settings.columns === '2';
  /** Each sidebar on its own: both, one of them, or none. */
  function showSidebars(library: boolean, notes: boolean): void {
    const at = document.activeElement;
    change({ columns: library ? (notes ? '3' : 'library') : notes ? '2' : '1' });
    // The keyboard does not stay in a column that is gone.
    const isGone = (!library && navColumn.contains(at)) || (!notes && list.el.contains(at));
    if (!isGone) return;
    if (currentPath() === undefined) (notes ? libraryToggle : listToggle).focus();
    else focusNote();
  }
  function renderColumnButtons(): void {
    const isLibraryOpen = isWide() ? hasLibrary() : root.dataset['drawer'] === 'open';
    for (const [button, name, isOpen] of [[libraryToggle, 'library', isLibraryOpen], [listToggle, 'note list', hasList()]] as const) {
      setLabel(button, `${isOpen ? 'Hide' : 'Show'} the ${name}`);
      button.dataset['open'] = String(isOpen);
    }
  }
  /** One column more or less, as Bear does for a swipe on a trackpad. */
  function stepColumns(step: 1 | -1): void {
    const next = Math.max(1, Math.min(3, 1 + Number(hasLibrary()) + Number(hasList()) + step));
    if (isWide()) change({ columns: String(next) as Settings['columns'] });
    else if (hasList() && step === 1) toggleDrawer(true);
    else if (root.dataset['drawer'] === 'open') toggleDrawer(false);
    else change({ columns: step === 1 ? '3' : '1' });
  }
  function focusNote(): void {
    if (currentPath() === undefined) return;
    if (workspace.view() === 'read') pane.focus({ preventScroll: true });
    else workspace.editor().focus();
  }
  function focusLibrary(): void {
    if (!isWide()) toggleDrawer(true);
    else if (!hasLibrary()) showSidebars(true, hasList());
    (navigation.el.querySelector<HTMLElement>('[aria-current]') ?? navigation.el.querySelector('button'))?.focus();
  }

  function showColumn(column: 'list' | 'note'): void {
    root.dataset['column'] = column;
  }
  function toggleDrawer(open = root.dataset['drawer'] !== 'open'): void {
    root.dataset['drawer'] = open ? 'open' : 'closed';
    renderColumnButtons();
    if (open) navigation.el.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true });
  }
  async function leaveNote(): Promise<void> {
    showColumn('list');
    await settle(currentPath());
  }

  // ── Rendering ───────────────────────────────────────────────────────────
  let headerKey = '';
  function renderHeader(): void {
    const tab = activeTab();
    const path = currentPath();
    const view = workspace.view();
    const isPinned = path !== undefined && shownPins().has(path);
    const key = JSON.stringify([path, tab?.saveState, tab?.dirty, view, settings.editor, isPinned, readOnly.has(path)]);
    if (key === headerKey) return; // runs on every keystroke
    headerKey = key;
    root.dataset['empty'] = String(path === undefined);
    root.dataset['view'] = view;
    const folder = path === undefined ? '' : folderOf(path).split('/').join(' / ');
    place.textContent = path === undefined ? '' : `${folder && `${folder} / `}${baseName(path)}`;
    place.title = place.textContent;
    const state = tab?.saveState ?? 'idle';
    saveState.textContent = SAVE_TEXT[state];
    saveState.dataset['state'] = state;
    announcer.textContent = state === 'failed' ? 'This note could not be saved. Your text is still here.' : '';
    viewSwitch.set(view === 'read' || view === 'split' ? view : 'edit');
    lockButton.hidden = !readOnly.has(path);
    pinButton.setAttribute('aria-pressed', String(isPinned));
    setLabel(pinButton, isPinned ? 'Unpin note' : 'Pin note');
    document.title = path === undefined ? 'OneMark' : baseName(path);
    list.setCurrent(path);
  }

  /** What the workspace and the archive leave of the library. */
  function limits(): { workspace?: string; hidden?: string } {
    const workspaceTag = tagMarks.workspace();
    const isInArchive = scope.kind === 'folder' && isArchived(scope.value);
    return {
      ...(workspaceTag === undefined ? {} : { workspace: workspaceTag }),
      ...(isInArchive ? {} : { hidden: ARCHIVE }),
    };
  }
  function queryOf(): NoteQuery {
    const base: NoteQuery = {
      text: list.search(),
      byTitle: settings.sort === 'title',
      ...limits(),
    };
    switch (scope.kind) {
      case 'today': return { ...base, since: new Date().setHours(0, 0, 0, 0) };
      case 'tasks': return { ...base, openTasks: true };
      case 'untagged': return { ...base, untagged: true };
      case 'tag': return { ...base, tag: scope.value };
      case 'folder': return { ...base, folder: scope.value };
      default: return base;
    }
  }

  /** The tag that the list shows, or undefined. */
  const listTag = (): string | undefined => (scope.kind === 'tag' ? scope.value : scope.kind === 'all' ? tagMarks.workspace() : undefined);
  /** The pinned notes of the list: in a tag, also those that are pinned only there. */
  function shownPins(): ReadonlySet<string> {
    const tag = listTag();
    return tag === undefined ? pinned : new Set([...pinned, ...tagMarks.notesPinnedIn(tag)]);
  }

  let listTurn = 0;
  async function renderList(): Promise<void> {
    if (single) return;
    const turn = ++listTurn;
    const found = await index.query(queryOf());
    const shown = shownPins();
    const rows = scope.kind === 'pinned' ? found.filter((row) => pinned.has(row.path)) : found;
    if (turn !== listTurn || destroyed) return;
    renderHeader(); // its pin follows the list
    const searching = list.search().trim() !== '';
    const ordered = searching ? rows : [...rows.filter((r) => shown.has(r.path)), ...rows.filter((r) => !shown.has(r.path))];
    list.render({
      title: scope.kind === 'all' && tagMarks.workspace() !== undefined ? `#${tagMarks.workspace()}` : scopeTitle(scope),
      rows: ordered,
      pinned: shown,
      current: currentPath(),
      empty: searching
        ? 'No notes match your search.'
        : scope.kind === 'all'
          ? 'No notes yet. Start one, or drop Markdown files here.'
          : 'No notes here.',
    });
  }
  function renderNavigation(): void {
    const workspaceTag = tagMarks.workspace();
    libraryName.textContent = workspaceTag === undefined ? library.name : `#${workspaceTag}`;
    navigation.render({
      overview,
      folders: folders.filter((folder) => !isArchived(folder)),
      canvases,
      // The entry has its own place; the folder shows its folders only.
      archive: hasArchive ? ARCHIVE : undefined,
      trashed,
      scope,
      pinnedNotes: [...pinned].filter((path) => !isArchived(path)).length,
      pinnedTags: tagMarks.pinned(),
      workspace: workspaceTag,
    });
  }

  async function renderInfo(): Promise<void> {
    const path = currentPath();
    if (!settings.info || path === undefined) return;
    const [backlinks, mentions, entry] = await Promise.all([
      index.backlinks(path),
      index.mentions(path),
      tree.stat(path).catch(() => undefined),
    ]);
    if (path !== currentPath()) return;
    await info.render(workspace.editor().state.doc.toString(), { backlinks, mentions, modifiedAt: entry?.modifiedAt });
  }

  /** Opens the panel at one part; the same key again closes it. */
  async function showInfo(part: InfoPart): Promise<void> {
    if (currentPath() === undefined) return;
    // Asked first: drawing the panel again takes the focus out of it.
    const isThere = settings.info && info.isAt(part);
    change({ info: !isThere });
    if (isThere) return;
    await renderInfo();
    info.show(part);
  }

  function select(next: Scope): void {
    if (!sameScope(scope, next)) list.setSearch('');
    scope = next;
    toggleDrawer(false);
    showColumn('list');
    renderNavigation();
    void renderList();
  }
  const openTag = (tag: string): void => select({ kind: 'tag', value: tag });

  /** Reads the library again: after a change here or by another program. */
  async function refresh(changed?: readonly string[]): Promise<void> {
    if (single) return;
    await index.refresh(changed);
    const turn = pinTurn;
    const entries = index.entries();
    const [nextOverview, pins, thrown] = await Promise.all([
      index.overview({ ...limits(), hidden: ARCHIVE }),
      markers.listPinned(library.id).catch(() => []),
      trash?.list().catch(() => []) ?? [],
    ]);
    if (destroyed) return;
    trashed = thrown.length;
    overview = nextOverview;
    folders = noteFolders(entries);
    hasArchive = entries.some((e) => e.kind === 'file' && isArchived(e.path) && isNotePath(e.path));
    canvases = entries.filter((e) => e.kind === 'file' && isCanvas(e.path)).map((e) => e.path);
    if (turn === pinTurn) pinned = new Set(pins.map((entry) => entry.path));
    // The scope can vanish: its last note lost the tag, or the folder moved.
    const gone =
      (scope.kind === 'folder' && !folders.includes(scope.value)) ||
      (scope.kind === 'folder' && scope.value === ARCHIVE && !hasArchive) ||
      (scope.kind === 'tag' && !overview.tags.some((t) => 'value' in scope && t.tag === scope.value));
    if (gone) scope = { kind: 'all' };
    // The last note lost the tag: an empty app would look like lost notes.
    if (tagMarks.workspace() !== undefined && overview.notes === 0) {
      setWorkspaceTag(undefined);
      return;
    }
    renderNavigation();
    renderHeader();
    plugins?.filesChanged();
    await renderList();
    await renderInfo();
    if (!changed || changed.some(isQuick)) await quickNotes?.refresh();
  }

  // ── Notes ───────────────────────────────────────────────────────────────
  const visits = createVisits();
  async function revisit(step: 1 | -1): Promise<void> {
    const path = visits.go(step);
    if (path === undefined) return;
    await openNote(path);
    // It is gone: another program deleted it.
    if (currentPath() !== path) visits.forget(path);
  }

  async function openNote(path: string, how: { heading?: string; edit?: boolean; keep?: boolean; cursor?: number } = {}): Promise<void> {
    const before = activeTab();
    const leaving = currentPath();
    await attempt('This note did not open.', async () => {
      const opened = await workspace.openInTab(refOf(path));
      // A plain click shows the note in place of the last one. A note that
      // was edited, or that was opened to keep, stays in its own tab.
      if (before && before.id === passing && before.id !== opened.id && !before.dirty && !how.keep) {
        await workspace.closeTab(before.id);
      }
      if (before?.id !== opened.id || leaving === undefined) passing = how.keep || how.edit ? undefined : opened.id;
      if (how.edit) {
        // Before the editor takes the focus: a fast typist has begun already,
        // and a later move would split the text.
        if (how.cursor !== undefined) workspace.placeCursor(opened.id, how.cursor);
        setView(settings.editor);
      }
      if (readOnly.has(path) && workspace.view() !== 'read') setView('read');
      visits.add(path);
      plugins?.noteOpened(path);
      renderHeader();
      showColumn('note');
      if (how.heading !== undefined) scrollToHeading(pane, how.heading);
      if (leaving !== path) await settle(leaving);
      await markers.markOpened(library.id, path).catch(() => undefined);
      await renderInfo();
    });
  }

  async function follow(target: string, heading?: string): Promise<void> {
    const path = await index.resolve(target, currentPath() ?? '');
    if (path === null) await createLinked(target);
    else await openNote(path, heading === undefined ? {} : { heading });
  }

  /** The first free name: `Note.md`, `Note 2.md`, … */
  async function freePath(folder: string, name: string): Promise<string> {
    const taken = new Set(index.entries().map((e) => e.path.toLowerCase()));
    const stem = name.replace(/\.(md|markdown)$/i, '');
    for (let n = 1; ; n++) {
      const path = inFolder(folder, `${stem}${n === 1 ? '' : ` ${n}`}.md`);
      if (taken.has(path.toLowerCase())) continue;
      // A file that came after the last read. One question, and not the whole folder.
      const isThere = await tree.stat(path).then(() => true, () => false);
      if (!isThere) return path;
    }
  }

  async function createNote(
    folder: string,
    name: string,
    content: string,
    cursor = content.length,
  ): Promise<string | undefined> {
    let path: string | undefined;
    await attempt('The note was not created.', async () => {
      const free = await freePath(folder, name);
      await tree.createFile(free, content);
      path = free;
      await openNote(free, { edit: true, cursor });
      await refresh([free]);
    });
    return path;
  }

  /** Without a folder a note would be lost, so this makes one first. */
  async function beginLibrary(): Promise<boolean> {
    if (!library.begin) return false;
    await attempt('The folder was not created.', () => library.begin?.() ?? Promise.resolve());
    return true;
  }
  async function newNote(folder = scope.kind === 'folder' ? scope.value : ''): Promise<void> {
    if (await beginLibrary()) return;
    // In a tag, a new note starts with it: else it would not be in the list.
    const tags = [scope.kind === 'tag' ? scope.value : undefined, tagMarks.workspace()].filter((t) => t !== undefined);
    // `#work/launch` is in `#work` already.
    const needed = tags.filter((t, i) => tags.findIndex((other) => other === t || other.startsWith(`${t}/`)) === i);
    const tag = needed.length > 0 ? `\n\n${needed.map((t) => `#${t}${t.includes(' ') ? '#' : ''}`).join(' ')}\n` : '';
    await createNote(folder, 'Untitled.md', `# ${tag}`, 2);
  }

  /** Today's note: opens it, or makes it from its template. */
  async function dailyNote(): Promise<void> {
    if (await beginLibrary()) return;
    const today = isoDate(new Date());
    const path = `${DAILY_FOLDER}/${today}.md`;
    const exists = await tree.stat(path).then(() => true, () => false);
    if (exists) {
      await openNote(path);
      return;
    }
    await attempt('The note was not created.', async () => {
      const template = await tree.read(refOf(DAILY_TEMPLATE)).catch(() => `# ${today}\n\n`);
      await tree.createFolder(DAILY_FOLDER);
      const text = fillTemplate(template, today);
      await tree.createFile(path, text);
      await openNote(path, { edit: true, cursor: text.length });
      await refresh();
    });
  }
  function insertTemplate(): void {
    const path = currentPath();
    if (path === undefined || !mayEdit()) return;
    openPalette('Insert a template', async (text) => {
      const found = await index.query({ text, folder: TEMPLATE_FOLDER, byTitle: true });
      if (found.length === 0 && text === '') toast(`Notes in the folder ${TEMPLATE_FOLDER} are your templates.`);
      return found.map((row) =>
        noteEntry(row, (template) =>
          void attempt('The template was not inserted.', async () => {
            const filled = fillTemplate(await tree.read(refOf(template)), baseName(path).replace(/\.(md|markdown)$/i, ''));
            if (workspace.view() === 'read') setEditing(true);
            const editor = workspace.editor();
            editor.dispatch(editor.state.replaceSelection(filled), { userEvent: 'input' });
          }),
        ),
      );
    });
  }

  // ── Quick notes ─────────────────────────────────────────────────────────
  let quickNotes: QuickNotesView | undefined;
  const isQuick = (path: string): boolean => path.startsWith(`${QUICK_FOLDER}/`) && isNotePath(path);
  async function readQuickNotes(): Promise<QuickNoteFile[]> {
    await workspace.flushSaves();
    const files = (await tree.listTree()).filter((e) => e.kind === 'file' && isQuick(e.path));
    const read = await Promise.all(
      files.map(async ({ path, modifiedAt }) => {
        const source = await tree.read(refOf(path)).catch(() => undefined);
        return source === undefined ? [] : [{ path, source, modifiedAt: modifiedAt ?? 0 }];
      }),
    );
    return read.flat();
  }
  async function createQuickNote(body: string, colour: QuickColour): Promise<QuickNoteFile | undefined> {
    let made: QuickNoteFile | undefined;
    await attempt('The quick note was not saved.', async () => {
      if (library.begin) throw new Error('open a folder first, so that your notes have a place');
      await tree.createFolder(QUICK_FOLDER);
      const path = await freePath(QUICK_FOLDER, quickNoteName(body));
      const source = writeQuickNote('', { colour, body });
      const { modifiedAt } = await tree.createFile(path, source);
      made = { path, source, modifiedAt: modifiedAt ?? Date.now() };
      library.announce?.();
      void refresh([path]);
    });
    return made;
  }
  /** Replaces a note that still has the text `before`, also when it is open. */
  async function replaceNote(path: string, content: string, before: string): Promise<void> {
    if (readOnly.has(path)) throw new Error('this note is protected from changes');
    await workspace.flushSaves();
    if ((await tree.read(refOf(path))) !== before) throw new Error('the note changed in the meantime');
    await storage.put({ name: path, content });
  }
  const lastColourKey = 'onemark.quick-colour';
  async function showQuickNotes(): Promise<QuickNotesView | undefined> {
    if (quickNotes) return quickNotes;
    if (await beginLibrary()) return undefined;
    const last = readQuickNote(`---\ncolor: ${kv.getItem(lastColourKey) ?? 'yellow'}\n---\n`).colour;
    quickNotes = openQuickNotes(
      {
        read: readQuickNotes,
        create: createQuickNote,
        write: (path, source, before) =>
          attempt('The quick note was not saved.', async () => {
            await replaceNote(path, source, before);
            library.announce?.();
            await syncOpenNotes();
            void index.refresh([path]).then(renderList);
          }),
        remove: (path) => removeNotes([path]),
        open: (path) => void openNote(path),
        draw: (body, path) => drawFrom(body, path, [path]),
        openLink: (url) => openLink(url, { confirm: (message) => confirmDialog({ title: message, action: 'Open' }) }),
        follow: (target, heading) => void follow(target, heading),
        tick: (source, position) => toggleTask(engine, source, position),
        copy: (text) => copy(text, 'Text copied'),
        dictate: hasDictation() ? (field) => void dictateInto(field) : undefined,
        onClose: () => {
          voice.stop();
          quickNotes = undefined;
        },
      },
      last,
      (colour) => kv.setItem(lastColourKey, colour),
    );
    await quickNotes.refresh();
    return quickNotes;
  }
  async function openAppLink(link: AppLink, { save }: { save: boolean }): Promise<void> {
    if (single) return;
    switch (link.do) {
      case 'daily': return dailyNote();
      case 'new': return newNote();
      case 'quick-notes': await showQuickNotes(); return;
      case 'open': {
        await index.refresh();
        // Only a note of this library, whatever the link says.
        const isHere = index.entries().some(({ kind, path }) => kind === 'file' && path === link.path && isNotePath(path));
        if (isHere) await openNote(link.path);
        else toast('OneMark does not find the note of this link.');
        return;
      }
      case 'quick-note': {
        if (save && link.text.trim() !== '') {
          const made = await createQuickNote(link.text, link.colour ?? 'yellow');
          await quickNotes?.refresh();
          if (made) toast('Quick note saved', { label: 'Show', run: () => void showQuickNotes() });
        } else (await showQuickNotes())?.compose(link.text, link.colour);
      }
    }
  }

  // ── Voice ───────────────────────────────────────────────────────────────
  const voice = createVoiceTyping({
    language: () => settings.voiceLanguage || navigator.language || 'en-US',
    isOnlineAllowed: () => settings.voiceOnline,
    allowOnline: () => change({ voiceOnline: true }),
  });
  const dictateInto = (field: HTMLTextAreaElement): Promise<void> =>
    voice.toggle({
      host: field.closest('dialog') ?? undefined,
      insert(text) {
        field.setRangeText(joinSpoken(field.value.slice(0, field.selectionStart), text), field.selectionStart, field.selectionEnd, 'end');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      },
    });
  async function dictate(): Promise<void> {
    const path = currentPath();
    if (path === undefined || !mayEdit()) return;
    if (workspace.view() === 'read') setEditing(true);
    await voice.toggle({
      insert(text) {
        // The user went to another note: the words belong to the first one.
        if (currentPath() !== path || workspace.view() === 'read') {
          voice.stop();
          return;
        }
        const editor = workspace.editor();
        const { from, to } = editor.state.selection.main;
        const insert = joinSpoken(editor.state.sliceDoc(Math.max(0, from - 200), from), text);
        editor.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' });
      },
    });
  }

  // ── Suggestions ─────────────────────────────────────────────────────────
  const [MOST_NOTES, MOST_LETTERS] = [150, 1_000_000];
  /** Reads the newest notes one by one, with a pause for the user in between. */
  async function learnWords(): Promise<void> {
    if (!settings.suggest || words || single) return;
    const model = createWordModel(navigator.language);
    words = model;
    let letters = 0;
    for (const { path } of await index.query({ limit: MOST_NOTES })) {
      if (destroyed || letters > MOST_LETTERS) return;
      const text = await tree.read(refOf(path)).catch(() => '');
      letters += text.length;
      model.learn(text.slice(0, MOST_LETTERS / 10));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  async function createLinked(target: string): Promise<void> {
    const relative = target.includes('/') ? resolveRelative('', target) : target;
    if (relative === null) return;
    const folder = target.includes('/') ? folderOf(relative) : folderOf(currentPath() ?? '');
    const title = baseName(relative).replace(/\.(md|markdown)$/i, '');
    await attempt('The note was not created.', async () => {
      if (folder !== '') await tree.createFolder(folder);
    });
    await createNote(folder, title, `# ${title}\n\n`);
  }

  /** Runs when the user leaves a note: names it after its title. */
  async function settle(path: string | undefined): Promise<void> {
    if (path === undefined || !UNTITLED.test(baseName(path))) return;
    await workspace.flushSaves();
    const text = await tree.read(refOf(path)).catch(() => undefined);
    if (text === undefined) return;
    if (/^[#\s]*$/.test(text)) {
      // Nothing was written: leave no empty file behind.
      if (path === currentPath()) return;
      workspace.closePath(path);
      await tree.deleteToTrash(path).catch(() => undefined);
      await refresh();
      return;
    }
    const first = text.split('\n').find((line) => line.trim() !== '') ?? '';
    const name = first
      .replace(/^#+\s*/, '')
      .replace(/[\\/:*?"<>|#^[\]`]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, 80)
      .trim();
    if (name !== '') await rename(path, baseName(await freePath(folderOf(path), name)));
  }

  /**
   * Moves a note or a folder and repairs the links to it and from it.
   * Answers what to tell the user about the links.
   */
  async function relocate(
    path: string,
    to: string,
    move: () => Promise<{ path: string }>,
    mark: () => Promise<unknown>,
  ): Promise<{ next: string; links: string | undefined }> {
    // A waiting save would write the old name again.
    await workspace.flushSaves();
    await index.refresh();
    const relinks = await index.relink(path, to);
    const { path: next } = await move();
    workspace.relocate(path, next);
    visits.move(path, next);
    readOnly.move(path, next);
    tagMarks.moveNote(path, next);
    await mark().catch(() => undefined);
    await repairCanvases(path, next);
    if (scope.kind === 'folder' && scope.value === path) scope = { kind: 'folder', value: next };
    const links = await finishEdits('Links updated', await repairLinks(storage, index, relinks));
    return { next, links };
  }
  /** The cards of a canvas name their files. */
  async function repairCanvases(from: string, to: string): Promise<void> {
    for (const { path } of (await tree.listTree()).filter((e) => e.kind === 'file' && isCanvas(e.path))) {
      try {
        const moved = moveFiles(parseCanvas(await tree.read(refOf(path))), from, to);
        if (moved) await storage.put({ name: path, content: serialiseCanvas(moved) });
      } catch {
        toast(`${baseName(path)} still shows the old place of ${baseName(to)}.`, undefined, 'error');
      }
    }
  }

  /** Shows what a change to many files did, also in the open notes. */
  async function finishEdits(what: string, result: EditResult): Promise<string | undefined> {
    if (result.changed > 0) {
      await syncOpenNotes();
      library.announce?.();
    }
    await refresh();
    return describeEdits(what, result);
  }

  async function rename(path: string, newName: string): Promise<void> {
    await attempt('The name did not change.', async () => {
      const { links } = await relocate(
        path,
        inFolder(folderOf(path), newName),
        () => tree.renamePath(path, newName),
        () => markers.renamePath(library.id, path, newName),
      );
      if (links) toast(links);
    });
  }
  async function askRename(path: string): Promise<void> {
    const name = await promptDialog({ title: 'Rename', label: 'New name', value: baseName(path), action: 'Rename' });
    if (name === null || name === baseName(path)) return;
    const ending = isNotePath(path) && !isNotePath(name) ? '.md' : isCanvas(path) && !isCanvas(name) ? '.canvas' : '';
    await rename(path, name + ending);
  }

  const countNotes = (count: number): string => (count === 1 ? '1 note' : `${count} notes`);
  /** Runs a change for each note, and goes on when one fails. */
  async function eachNote(paths: string[], failure: string, run: (path: string) => Promise<void>): Promise<void> {
    const failed: string[] = [];
    let reason = new Error();
    for (const path of paths) {
      try {
        await run(path);
      } catch (error) {
        failed.push(baseName(path));
        reason = error instanceof Error ? error : new Error(String(error));
      }
    }
    if (failed.length > 0) {
      await attempt(`${failure} ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ', …' : ''}.`, () => Promise.reject(reason));
    }
  }

  /** Moves notes; each one knows its folder, so Undo can use it too. */
  async function moveNotes(moves: Array<{ path: string; folder: string }>): Promise<void> {
    const wanted = moves.filter(({ path, folder }) => folderOf(path) !== folder);
    const back: Array<{ path: string; folder: string }> = [];
    let said: string | undefined;
    await eachNote(wanted.map(({ path }) => path), 'Not moved:', async (path) => {
      const { folder } = wanted.find((move) => move.path === path) as { folder: string };
      const { next, links } = await relocate(
        path,
        inFolder(folder, baseName(path)),
        () => tree.movePath(path, folder),
        () => markers.movePath(library.id, path, folder),
      );
      back.push({ path: next, folder: folderOf(path) });
      said = links ?? said;
    });
    const [first] = back;
    if (!first) return;
    const target = folderOf(first.path) === '' ? library.name : folderOf(first.path);
    const moved = `${back.length === 1 ? 'Moved' : `Moved ${countNotes(back.length)}`} to ${target}`;
    toast(said && back.length === 1 ? `${moved}. ${said}` : moved, { label: 'Undo', run: () => void moveNotes(back) });
  }
  async function archiveNotes(paths: string[]): Promise<void> {
    await attempt('The archive was not created.', async () => {
      await tree.createFolder(ARCHIVE);
      await moveNotes(paths.map((path) => ({ path, folder: ARCHIVE })));
    });
  }
  function askMove(paths: string[]): void {
    openPalette('Move to folder', async (text) =>
      ['', ...folders]
        .filter((folder) => paths.some((path) => folderOf(path) !== folder) && folder.toLowerCase().includes(text.toLowerCase()))
        .map((folder) => ({
          label: folder === '' ? library.name : folder,
          run: () => void moveNotes(paths.map((path) => ({ path, folder }))),
        })),
    );
  }

  /** To the trash of the system, or to the one of the library: then with its id there. */
  async function throwAway(path: string): Promise<string | undefined> {
    if (trash) return trash.put(path);
    await tree.deleteToTrash(path);
    return undefined;
  }
  async function putBack(id: string): Promise<void> {
    await attempt('It was not put back.', async () => {
      const paths = await (trash as Trash).restore(id);
      await refresh();
      const [first] = paths;
      if (paths.length === 1 && first !== undefined && isNotePath(first)) await openNote(first);
      else toast(`${paths.length} files are back`);
    });
  }
  async function showTrash(): Promise<void> {
    if (trash) await openTrashPanel({ trash, restore: ({ id }) => putBack(id), onErase: () => void refresh() });
  }

  async function removeNotes(paths: string[]): Promise<void> {
    await workspace.flushSaves();
    const removed: Array<{ path: string; content: string; id: string | undefined }> = [];
    await eachNote(paths, 'Not deleted:', async (path) => {
      const content = await tree.read(refOf(path));
      const id = await throwAway(path);
      removed.push({ path, content, id });
      workspace.closePath(path);
      visits.forget(path);
      readOnly.forget(path);
      await markers.deletePath(library.id, path).catch(() => undefined);
    });
    const [first] = removed;
    if (!first) return;
    if (currentPath() === undefined) showColumn('list');
    await refresh();
    toast(removed.length === 1 ? `Deleted ${baseName(first.path)}` : `Deleted ${countNotes(removed.length)}`, {
      label: 'Undo',
      run: () => void restoreNotes(removed),
    });
  }
  async function restoreNotes(notes: Array<{ path: string; content: string; id: string | undefined }>): Promise<void> {
    await eachNote(notes.map(({ path }) => path), 'Not restored:', async (path) => {
      const id = notes.find((note) => note.path === path)?.id;
      if (trash && id !== undefined) {
        await trash.restore(id);
        return;
      }
      if (folderOf(path) !== '') await tree.createFolder(folderOf(path));
      await tree.createFile(path, (notes.find((note) => note.path === path) as { content: string }).content);
    });
    await refresh();
    if (notes.length === 1) await openNote((notes[0] as { path: string }).path);
  }

  /** Pins the notes, or unpins them when all are pinned. */
  async function togglePins(paths: string[]): Promise<void> {
    const shown = shownPins();
    await setPins(paths, paths.every((path) => shown.has(path)) ? 'none' : 'all');
  }
  /** Pins notes in every list, only in the tag of this list, or not at all. */
  async function setPins(paths: string[], where: 'all' | 'tag' | 'none'): Promise<void> {
    await attempt('The pin did not change.', async () => {
      const tag = listTag();
      for (const path of paths) await (where === 'all' ? markers.pin(library.id, path) : markers.unpin(library.id, path));
      if (tag !== undefined) tagMarks.setNotePins(tag, paths, where === 'tag');
      pinned = new Set((await markers.listPinned(library.id)).map((entry) => entry.path));
      pinTurn++;
      if (scope.kind === 'pinned' && pinned.size === 0) scope = { kind: 'all' };
      renderHeader();
      renderNavigation();
      await renderList();
    });
  }

  async function newFolder(parent: string): Promise<void> {
    const name = await promptDialog({ title: 'New folder', label: 'Folder name', action: 'Create' });
    if (name === null) return;
    await attempt('The folder was not created.', async () => {
      const { path } = await tree.createFolder(inFolder(parent, name));
      await refresh();
      select({ kind: 'folder', value: path });
    });
  }
  async function removeFolder(path: string): Promise<void> {
    const { length } = await index.query({ folder: path });
    const sure = await confirmDialog({
      title: `Delete the folder ${baseName(path)}?`,
      detail: `${length === 1 ? 'It holds 1 note.' : `It holds ${length} notes.`} The folder goes to the trash.`,
      action: 'Delete folder',
      danger: true,
    });
    if (!sure) return;
    await attempt('The folder was not deleted.', async () => {
      await workspace.flushSaves();
      const id = await throwAway(path);
      workspace.closePath(path);
      await markers.deletePath(library.id, path).catch(() => undefined);
      await refresh();
      if (id !== undefined) toast(`Deleted ${baseName(path)}`, { label: 'Undo', run: () => void putBack(id) });
    });
  }

  // ── Tags ────────────────────────────────────────────────────────────────
  async function editTag(tag: string, next: string | null): Promise<void> {
    await attempt('The tag did not change.', async () => {
      await workspace.flushSaves();
      await index.refresh();
      const result = await changeTag(storage, index, tag, next);
      if (result.changed > 0) tagMarks.rename(tag, next);
      if (next !== null && result.changed > 0 && scope.kind === 'tag' && scope.value === tag) {
        scope = { kind: 'tag', value: next };
      }
      const said = await finishEdits(next === null ? `#${tag} removed` : `#${tag} is now #${next}`, result);
      if (said) toast(said);
    });
  }
  async function askRenameTag(tag: string): Promise<void> {
    const answer = await promptDialog({ title: `Rename #${tag}`, label: 'New tag', value: tag, action: 'Rename' });
    const next = answer?.replace(/^#|#$/g, '').replace(/^\/+|\/+$/g, '').trim().toLowerCase();
    if (!next || next === tag) return;
    if (!/^[\p{L}\p{N}_/ -]*\p{L}[\p{L}\p{N}_/ -]*$/u.test(next)) {
      toast('A tag needs a letter. It can hold letters, numbers, spaces, - _ and /.', undefined, 'error');
      return;
    }
    await editTag(tag, next);
  }
  async function askRemoveTag(tag: string): Promise<void> {
    const { length } = await index.query({ tag });
    const sure = await confirmDialog({
      title: `Remove #${tag} from ${length === 1 ? '1 note' : `${length} notes`}?`,
      detail: 'The notes stay. Tags below this one go too.',
      action: 'Remove tag',
      danger: true,
    });
    if (sure) await editTag(tag, null);
  }
  function setWorkspaceTag(tag: string | undefined): void {
    tagMarks.setWorkspace(tag);
    list.setSearch('');
    scope = { kind: 'all' };
    showColumn('list');
    void refresh();
  }
  /** At the top of the library menu: out of the workspace, or into another. */
  function workspaceItems(): Array<MenuItem | '-'> {
    const current = tagMarks.workspace();
    const others = [...tagMarks.pinned()].filter((tag) => tag !== current);
    if (current === undefined && others.length === 0) return [];
    return [
      ...(current === undefined ? [] : [{ label: `Leave #${current}`, icon: 'back' as const, run: () => setWorkspaceTag(undefined) }]),
      ...others.map((tag) => ({ label: `Only #${tag}`, icon: 'tag' as const, run: () => setWorkspaceTag(tag) })),
      '-',
    ];
  }
  function tagMenu(tag: string): Array<MenuItem | '-'> {
    const isPinned = tagMarks.pinned().has(tag);
    return [
      // Tags below another one stay with it, so only the first level has pins.
      ...(tag.includes('/')
        ? []
        : [{ label: isPinned ? 'Unpin tag' : 'Pin tag', icon: 'pin' as const, run: () => (tagMarks.togglePin(tag), renderNavigation()) }]),
      { label: 'Show only this tag', icon: 'search', run: () => setWorkspaceTag(tag) },
      { label: 'New note with this tag', icon: 'compose', run: () => (select({ kind: 'tag', value: tag }), void newNote()) },
      { label: 'Rename tag…', icon: 'tag', run: () => void askRenameTag(tag) },
      '-',
      { label: 'Remove tag…', icon: 'trash', danger: true, run: () => void askRemoveTag(tag) },
    ];
  }

  // ── Menus ───────────────────────────────────────────────────────────────
  const sayCopied = (work: Promise<void>, said: string): void =>
    void work.then(() => toast(said), () => toast('Copy is not allowed here.', undefined, 'error'));
  const copy = (text: string, said: string): void => sayCopied(navigator.clipboard.writeText(text), said);
  /** A text program gets the table, a code editor gets its HTML. */
  function copyTableHtml(markdown: string): void {
    const html = workspace.drawBlock(markdown, () => {}).then((block) => {
      const table = block.querySelector('table')!;
      for (const node of [table, ...table.querySelectorAll('*')]) {
        for (const { name } of [...node.attributes]) if (/^(?:class|id|data-.*)$/.test(name)) node.removeAttribute(name);
      }
      return table.outerHTML;
    });
    const as = (type: string): Promise<Blob> => html.then((text) => new Blob([text], { type }));
    // Safari allows a copy only when it starts at the click, so the work goes in as a promise.
    const start = async (): Promise<void> =>
      navigator.clipboard.write([new ClipboardItem({ 'text/html': as('text/html'), 'text/plain': as('text/plain') })]);
    sayCopied(start(), 'Table copied as HTML');
  }

  function fileItems(path: string): Array<MenuItem | '-'> {
    if (single) return [];
    return [
      { label: 'Rename…', icon: 'compose', run: () => void askRename(path) },
      { label: 'Move to…', icon: 'folder', run: () => askMove([path]) },
      isArchived(path)
        ? { label: 'Take out of the archive', icon: 'archive', run: () => void moveNotes([{ path, folder: '' }]) }
        : { label: 'Archive', icon: 'archive', run: () => void archiveNotes([path]) },
      {
        label: 'Duplicate',
        icon: 'note',
        run: () =>
          void attempt('The note was not copied.', async () => {
            const { path: twin } = await tree.duplicatePath(path);
            await refresh();
            await openNote(twin);
          }),
      },
      { label: 'Copy link to note', icon: 'link', run: () => copy(`[[${baseName(path).replace(/\.md$/i, '')}]]`, 'Link copied') },
      '-',
      { label: 'Delete', icon: 'trash', danger: true, run: () => void removeNotes([path]) },
    ];
  }
  function windowItem(path: string): MenuItem[] {
    const { openWindow } = library;
    if (single || !openWindow) return [];
    const run = (): void =>
      void attempt('The window did not open.', async () => {
        await workspace.flushSaves(); // the other window reads the file
        await openWindow(path);
      });
    return [{ label: 'Open in new window', icon: 'canvas', run }];
  }
  function listMenu(row: NoteRow): Array<MenuItem | '-'> {
    const tag = listTag();
    return [
      { label: 'Open in new tab', icon: 'plus', run: () => void openNote(row.path, { keep: true }) },
      ...windowItem(row.path),
      { label: shownPins().has(row.path) ? 'Unpin' : 'Pin', icon: 'pin', run: () => void togglePins([row.path]) },
      ...(tag === undefined || tagMarks.notesPinnedIn(tag).has(row.path)
        ? []
        : [{ label: `Pin in #${tag} only`, icon: 'pin' as const, run: () => void setPins([row.path], 'tag') }]),
      { label: 'Select', icon: 'tasks', run: () => list.pick(row.path) },
      ...fileItems(row.path),
    ];
  }
  function folderMenu(path: string): Array<MenuItem | '-'> {
    return [
      { label: 'New note here', icon: 'compose', run: () => void newNote(path) },
      { label: 'New folder…', icon: 'folder', run: () => void newFolder(path) },
      { label: 'Rename…', icon: 'note', run: () => void askRename(path) },
      '-',
      { label: 'Delete…', icon: 'trash', danger: true, run: () => void removeFolder(path) },
    ];
  }
  function noteMenu(): Array<MenuItem | '-'> {
    const path = currentPath();
    if (path === undefined) return [{ label: 'New note', icon: 'compose', run: () => void newNote() }];
    return [
      {
        label: 'Edit as plain Markdown',
        checked: settings.editor === 'source',
        run: () => setEditor(settings.editor === 'source' ? 'live' : 'source'),
      },
      '-',
      ...(workspace.view() === 'read'
        ? []
        : [
            { label: 'Fold all', icon: 'down' as const, run: () => void foldAll(workspace.editor()) },
            { label: 'Unfold all', icon: 'chevron' as const, run: () => void unfoldAll(workspace.editor()) },
          ]),
      ...(hasDictation() ? [{ label: 'Voice typing', icon: 'mic' as const, run: () => void dictate() }] : []),
      { label: 'Protect from changes', icon: 'lock', checked: readOnly.has(path), run: () => toggleReadOnly() },
      { label: 'Copy Markdown', icon: 'code', run: () => copy(workspace.editor().state.doc.toString(), 'Markdown copied') },
      { label: 'Export…', icon: 'export', run: () => void exportNotes([path]) },
      { label: 'Print or save as PDF', icon: 'note', run: () => printNote() },
      ...windowItem(path),
      ...(single ? [] : (['-'] as const)),
      ...fileItems(path),
    ];
  }

  /** One file per note. Images are inside it, so the file works alone. */
  async function exportNotes(paths: string[]): Promise<void> {
    const format = await chooseDialog({
      title: paths.length === 1 ? 'Export this note' : `Export ${countNotes(paths.length)}`,
      options: EXPORT_FORMATS,
    });
    if (format === null) return;
    await workspace.flushSaves();
    const files: ExportedFile[] = [];
    await eachNote(paths, 'Not exported:', async (path) => {
      const block = await drawFrom(await tree.read(refOf(path)), path, [path]);
      const name = baseName(path).replace(/\.(md|markdown)$/i, '').replace(/[\\/:]/g, '-');
      const title = block.querySelector('h1')?.textContent?.trim() || name;
      files.push({ name: `${name}.${format}`, bytes: await buildExport(format, { block, title }, workspace.exportCss()) });
    });
    if (files.length === 0) return;
    await attempt('The export did not work.', async () => {
      const place = await library.exportFiles(files);
      if (place === null) return;
      const { showExport } = library;
      toast(
        `Exported ${files.length === 1 ? files[0]!.name : countNotes(files.length)}${place && ` to the folder ${place}`}`,
        showExport && { label: 'Show the file', run: () => void attempt('The folder did not open.', showExport) },
      );
    });
  }
  function printNote(): void {
    setView('read');
    workspace.print();
  }

  // ── Commands ────────────────────────────────────────────────────────────
  const quickOpen = (): void =>
    openPalette('Open a note', async (text) =>
      (await index.query({ text, limit: 40, ...limits() })).map((row) => noteEntry(row, (path) => void openNote(path))),
    );
  function commandEntries(): PaletteEntry[] {
    const commands = MENU_COMMANDS.filter(({ id }) => id !== 'commands' && (id !== 'open-folder' || canOpenFolder())).map(
      ({ id, label }) => ({ label, detail: acceleratorFor(id, platform), run: () => void run(id) }),
    );
    const actions = noteMenu().filter((item): item is MenuItem => item !== '-');
    return [
      ...commands,
      ...actions.map((item) => ({ label: item.label, run: item.run })),
      ...(trash ? [{ label: 'Trash', run: () => void showTrash() }] : []),
      ...(plugins ? [{ label: 'Plugins', run: () => void run('plugins') }, ...plugins.commands()] : []),
    ];
  }
  const canOpenFolder = (): boolean => options.libraryMenu().some((item) => item.label === 'Open folder…');

  /** The commands that change what is on the screen, and never a text. */
  function runView(command: string): boolean {
    switch (command) {
      case 'columns-1': case 'columns-2': case 'columns-3':
        change({ columns: command.slice(-1) as Settings['columns'] });
        return true;
      case 'text-bigger': change({ textSize: nextTextSize(settings.textSize, 1) }); return true;
      case 'text-smaller': change({ textSize: nextTextSize(settings.textSize, -1) }); return true;
      case 'text-normal': change({ textSize: '16' }); return true;
      case 'info': change({ info: !settings.info }); return true;
      case 'info-contents': case 'info-links': case 'info-details':
        void showInfo(command.slice(5) as InfoPart);
        return true;
      case 'find': return find();
      case 'read-only': toggleReadOnly(); return true;
      case 'back': void revisit(-1); return true;
      case 'forward': void revisit(1); return true;
      case 'go-all': case 'go-untagged': case 'go-tasks': case 'go-today':
        select({ kind: command.slice(3) as 'all' | 'untagged' | 'tasks' | 'today' });
        return true;
      case 'go-pinned':
        if (pinned.size > 0) select({ kind: 'pinned' });
        else toast('No note is pinned');
        return true;
      case 'go-archive':
        if (hasArchive) select({ kind: 'folder', value: ARCHIVE });
        else toast('The archive is empty');
        return true;
      case 'go-tag-1': case 'go-tag-2': case 'go-tag-3': case 'go-tag-4': {
        // As in the library: the pinned tags first, without the tags below a tag.
        const tags = byPin(overview.tags, tagMarks.pinned()).filter(({ tag }) => !tag.includes('/'));
        const tag = tags[Number(command.slice(-1)) - 1]?.tag;
        if (tag !== undefined) openTag(tag);
        return true;
      }
      default: return false;
    }
  }

  /** The commands that need the whole library: a window with one file has none. */
  function runLibrary(command: string): boolean {
    switch (command) {
      case 'quick-note': void showQuickNotes(); return true;
      case 'daily-note': void dailyNote(); return true;
      case 'insert-template': insertTemplate(); return true;
      case 'graph': void showGraph(); return true;
      case 'new-canvas': void newCanvas(); return true;
      case 'plugins': if (plugins) pluginsPanel = openPluginsPanel(plugins); return true;
      default: return false;
    }
  }

  /** The dialogs of the app, and the voice. */
  function runDialog(command: string): boolean {
    switch (command) {
      case 'settings':
        openSettingsPanel(settings, {
          onChange: change,
          themes: ownThemes,
          onThemes: () => void run('themes'),
          onPlugins: plugins && (() => void run('plugins')),
          hasVoice: hasDictation(),
        });
        return true;
      case 'themes':
        openThemesPanel({
          themes: ownThemes,
          current: () => settings.palette,
          choose: (palette) => change({ palette }),
          give: (name, text) =>
            void attempt('The theme was not exported.', async () => {
              const place = await library.exportFiles([{ name, bytes: new TextEncoder().encode(text) }]);
              if (place !== null) toast(`Exported ${name}${place && ` to the folder ${place}`}`);
            }),
        });
        return true;
      case 'dictate':
        if (hasDictation()) void dictate();
        else toast('This browser cannot write what you say. Chrome, Edge and Safari can.');
        return true;
      default: return false;
    }
  }

  /** Runs a command of the menu, a shortcut or the palette. */
  function run(command: string): boolean {
    switch (command) {
      case 'new-tab': void newNote(); return true;
      case 'open-folder': options.libraryMenu().find((item) => item.label === 'Open folder…')?.run(); return true;
      case 'save': void attempt('The note was not saved.', () => workspace.save()); return true;
      case 'quick-open': quickOpen(); return true;
      case 'commands':
        openPalette('Run a command', async (text) =>
          commandEntries().filter((entry) => entry.label.toLowerCase().includes(text.toLowerCase())),
        );
        return true;
      case 'toggle-edit': if (currentPath() !== undefined) setEditing(workspace.view() === 'read'); return true;
      case 'typewriter':
        change({ typewriter: !settings.typewriter });
        toast(`Typewriter mode is ${settings.typewriter ? 'on' : 'off'}`);
        return true;
      case 'toggle-library':
        if (isWide()) showSidebars(!hasLibrary(), hasList());
        else toggleDrawer();
        return true;
      case 'toggle-list': showSidebars(hasLibrary(), !hasList()); return true;
      case 'toggle-sidebar': change({ columns: settings.columns === '1' ? '3' : '1' }); return true;
      case 'search':
        if (!hasList()) change({ columns: '3' });
        showColumn('list');
        list.focusSearch();
        return true;
      case 'toggle-theme': {
        const order = ['system', 'light', 'dark'] as const;
        const theme = order[(order.indexOf(settings.theme) + 1) % order.length] as Settings['theme'];
        change({ theme });
        toast(`Theme: ${theme}`);
        return true;
      }
      case 'bold': case 'italic': case 'code': case 'heading': case 'list': case 'quote':
        if (currentPath() === undefined || workspace.view() === 'read') return false;
        workspace.insertGfm(command);
        return true;
      default: return (!single && runLibrary(command)) || runDialog(command) || runView(command);
    }
  }

  // ── Plugins ─────────────────────────────────────────────────────────────
  let plugins: Plugins | undefined;
  let pluginsPanel: { refresh(): void } | undefined;
  let pluginRefresh: ReturnType<typeof setTimeout> | undefined;
  /** What a plugin may ask for. The host has checked its rights already. */
  const pluginApp: PluginApp = {
    async files() {
      const entries = index.entries();
      return {
        files: entries
          .filter((e) => e.kind === 'file' && isNotePath(e.path))
          .map(({ path, size, modifiedAt }) => ({ path, size: size ?? 0, modifiedAt: modifiedAt ?? 0 })),
        folders: entries.filter((e) => e.kind === 'folder').map((e) => e.path),
      };
    },
    async read(path) {
      await workspace.flushSaves();
      return tree.read(refOf(path));
    },
    async write(path, content, before) {
      await replaceNote(path, content, before);
      afterPluginChange();
    },
    async create(path, content) {
      const { size, modifiedAt } = await tree.createFile(path, content);
      afterPluginChange();
      return { path, size: size ?? 0, modifiedAt: modifiedAt ?? 0 };
    },
    async createFolder(path) {
      await tree.createFolder(path);
      afterPluginChange();
    },
    trash: (path) => removeNotes([path]),
    open: (path) => openNote(path),
    note() {
      const path = currentPath();
      if (path === undefined) return undefined;
      const { doc, selection } = workspace.editor().state;
      return { path, text: doc.toString(), ranges: selection.ranges.map(({ anchor, head }) => [anchor, head]) };
    },
    edit(before, text, ranges) {
      if (currentPath() !== before.path || workspace.editor().state.doc.toString() !== before.text) return false;
      if (!mayEdit()) return true; // it has told the user why
      if (workspace.view() === 'read') setEditing(true);
      replaceText(workspace.editor(), text, ranges);
      return true;
    },
    newPictures: (before, after) => newPictures(before, after, (markdown) => options.renderHtml(markdown, 'light')),
    say: (text, tone) => toast(text, undefined, tone),
    ask: (question) => confirmDialog(question),
    choose: (title, find) => openPalette(title, find),
    window: (title, on) => openPluginPage(title, on),
  };
  /** A plugin can change many notes at once: read the library after the last one. */
  function afterPluginChange(): void {
    clearTimeout(pluginRefresh);
    pluginRefresh = setTimeout(() => {
      library.announce?.();
      onDiskChange();
    }, 200);
  }
  async function startPlugins(): Promise<void> {
    if (!options.plugins) return;
    const started = await createPlugins({
      ...options.plugins,
      libraryId: library.id,
      app: pluginApp,
      onChange: () => pluginsPanel?.refresh(),
    });
    if (destroyed) started.destroy();
    else plugins = started;
  }

  // ── Canvas ──────────────────────────────────────────────────────────────
  async function newCanvas(): Promise<void> {
    const name = await promptDialog({ title: 'New canvas', label: 'Name', value: 'Canvas', action: 'Create' });
    if (name === null) return;
    await attempt('The canvas was not created.', async () => {
      const path = `${name.replace(/\.canvas$/i, '')}.canvas`;
      await tree.createFile(path, serialiseCanvas(EMPTY_CANVAS));
      await refresh();
      await showCanvas(path);
    });
  }
  async function showCanvas(path: string): Promise<void> {
    await attempt('The canvas did not open.', async () => {
      const text = await tree.read(refOf(path));
      const { openCanvas } = await import('../canvas/canvas-view.js');
      const read = (file: string): Promise<string | undefined> => tree.read(refOf(file)).catch(() => undefined);
      let view: CanvasView | undefined = undefined as CanvasView | undefined;
      const saver = createCanvasSaver(text, {
        read: () => read(path),
        write: async (next) => {
          await storage.put({ name: path, content: next });
          library.announce?.();
        },
        keepMine: () =>
          confirmDialog({
            title: `${baseName(path)} changed in another place`,
            detail: 'Keep mine replaces the other version. Cancel loads it and drops your last change.',
            action: 'Keep mine',
          }),
        load: (next) => view?.replace(readCanvas(next)),
        failed: () => toast('The canvas is not saved. It tries again after your next change.', undefined, 'error'),
      });
      const onHide = (): void => void saver.flush();
      window.addEventListener('pagehide', onHide);
      view = openCanvas(baseName(path).replace(/\.canvas$/i, ''), parseCanvas(text), {
        draw: (markdown, file = path) => drawFrom(markdown, file, [path, file]),
        note: async (file) => (await read(file)) ?? null,
        image: (file) => library.image(file),
        save: (canvas) => saver.save(canvas),
        openNote: (file) => void openNote(file),
        openLink: (url) => openLink(url, { confirm: (message) => confirmDialog({ title: message, action: 'Open' }) }),
        follow: (target, heading) => void follow(target, heading),
        pickFile,
        ask: (question, value) => promptDialog({ title: question, label: question, value, action: 'Save', allowEmpty: true }),
        onClose: () => {
          window.removeEventListener('pagehide', onHide);
          void saver.flush();
        },
      });
    });
  }
  /** Another program can write anything; the canvas on the screen stays then. */
  function readCanvas(text: string): Canvas {
    try {
      return parseCanvas(text);
    } catch {
      toast('The other version is not a canvas.', undefined, 'error');
      return EMPTY_CANVAS;
    }
  }
  function pickFile(onPick: (path: string) => void): void {
    openPalette('Add a note or an image', async (text) => {
      const words = text.toLowerCase();
      const files = index.entries().filter((e) => e.kind === 'file' && !isCanvas(e.path) && e.path.toLowerCase().includes(words));
      return files.slice(0, 40).map((file) => ({ label: file.name, detail: folderOf(file.path), run: () => onPick(file.path) }));
    });
  }

  async function showGraph(): Promise<void> {
    await attempt('The graph did not open.', async () => {
      await index.refresh();
      openGraph(await index.graph(), {
        current: currentPath(),
        onOpen: (path) => void openNote(path),
        onCreate: (name) => void createLinked(name),
      });
    });
  }

  // ── Imports ─────────────────────────────────────────────────────────────
  async function importFiles(files: Iterable<File>): Promise<void> {
    const folder = scope.kind === 'folder' ? scope.value : '';
    let lastPath: string | undefined;
    await attempt('The import stopped.', async () => {
      if (library.begin) throw new Error('open a folder first, so that your notes have a place');
      for (const file of files) {
        if (!isNotePath(file.name) && !file.name.toLowerCase().endsWith('.txt')) continue;
        lastPath = await freePath(folder, file.name.replace(/\.txt$/i, '.md'));
        await tree.createFile(lastPath, await file.text());
      }
      await refresh();
    });
    if (lastPath === undefined) toast('Drop Markdown or text files to add them.');
    else await openNote(lastPath);
  }

  // ── Session ─────────────────────────────────────────────────────────────
  const sessionKey = `onemark.session.${library.id}`;
  let savedSession = '';
  function saveSession(): void {
    if (single || !restored) return;
    const value = JSON.stringify({ tabs: workspace.exportSession(), active: currentPath() ?? null });
    if (value !== savedSession) kv.setItem(sessionKey, value);
    savedSession = value;
  }
  let restored = false;
  async function restoreSession(): Promise<void> {
    try {
      const saved = JSON.parse(kv.getItem(sessionKey) ?? 'null') as { tabs?: SessionTab[]; active?: string } | null;
      if (Array.isArray(saved?.tabs)) await workspace.restoreSession(saved.tabs);
      const active = workspace.tabs().find((tab) => tab.refId !== undefined && tab.refId === saved?.active);
      if (active) workspace.activateTab(active.id);
    } catch {
      // a broken session costs the open tabs, never the start
    }
    restored = true;
  }

  // ── Events ──────────────────────────────────────────────────────────────
  let lastSave: SaveState = 'idle';
  let infoTimer: ReturnType<typeof setTimeout> | undefined;
  const stopTabs = workspace.onTabsChanged(() => {
    const tab = activeTab();
    if (tab?.dirty && tab.id === passing) passing = undefined;
    root.dataset['tabs'] = String(workspace.tabs().length);
    renderHeader();
    saveSession();
    const state = tab?.saveState ?? 'idle';
    if (state === 'saved' && lastSave !== 'saved') {
      library.announce?.();
      const path = currentPath();
      void refresh(path === undefined ? undefined : [path]);
    }
    lastSave = state;
    clearTimeout(infoTimer);
    infoTimer = setTimeout(() => void renderInfo(), 300);
  });

  let asking = false;
  async function syncOpenNotes(): Promise<void> {
    if (asking) return; // one question at a time
    asking = true;
    await workspace
      .syncWithDisk((title) =>
        confirmDialog({
          title: `${title} changed in another place`,
          detail: 'You also have changes here that are not saved. Keep mine replaces the other version. Cancel loads it and drops your changes.',
          action: 'Keep mine',
        }),
      )
      .finally(() => (asking = false));
  }
  let nextFullRead = 0;
  let fullRead: ReturnType<typeof setTimeout> | undefined;
  /**
   * Another program changed something. Notes that it names cost little. The
   * whole library costs more, so a busy folder must not keep the device busy:
   * the app rests ten times as long as the last read took.
   */
  function readAgain(paths?: string[]): void {
    if (paths?.every(isNotePath)) return void refresh(paths);
    clearTimeout(fullRead);
    const read = async (): Promise<void> => {
      const start = performance.now();
      await refresh();
      nextFullRead = performance.now() + 10 * (performance.now() - start);
    };
    fullRead = setTimeout(() => void read(), Math.max(0, nextFullRead - performance.now()));
  }
  const onDiskChange = (paths?: string[]): void => {
    readAgain(paths);
    void syncOpenNotes();
  };
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') void workspace.flushSaves();
    // Coming back is the moment to look for changes: phones and browsers
    // report none for the time in the background.
    else onDiskChange();
  };
  const onPageHide = (): void => void workspace.flushSaves();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  const stopSwipe = wireSwipeDrawer(root, () => root.dataset['drawer'] === 'open', (action) => {
    if (action === 'open-info') {
      if (root.dataset['column'] === 'note' && currentPath() !== undefined) change({ info: true });
    } else if (root.dataset['column'] === 'list') toggleDrawer(action === 'open-drawer');
    else if (action === 'open-drawer') void leaveNote();
  });
  const stopFingers = wireTwoFingerSwipe(note, (swipe) => {
    if (swipe === 'right') void revisit(-1);
    else if (swipe === 'left') void revisit(1);
    else scrollNote(swipe === 'down' ? 'top' : 'bottom');
  });
  const stopTrackpad = single ? () => {} : wireTrackpadSwipe(root, (swipe) => stepColumns(swipe === 'right' ? 1 : -1));
  const pull = el('div', 'om-pull', icon('search'), 'Find in this note');
  pull.setAttribute('aria-hidden', 'true');
  pull.hidden = true;
  surface.append(pull);
  const isAtTop = (): boolean =>
    currentPath() !== undefined && (workspace.view() === 'read' ? pane : workspace.editor().scrollDOM).scrollTop <= 0;
  const stopPull = wirePullDown(surface, isAtTop, (part) => {
    pull.hidden = part === 0;
    pull.style.setProperty('--pull', String(part));
    pull.dataset['ready'] = String(part === 1);
  }, () => void find());
  const hasColumns = (): boolean => typeof matchMedia === 'function' && matchMedia('(min-width: 720px)').matches;
  const stopColumnSwipe = single ? () => {} : wireColumnSwipe(root, hasColumns, (swipe) => stepColumns(swipe === 'right' ? 1 : -1));
  const onEscape = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && root.dataset['drawer'] === 'open') toggleDrawer(false);
  };
  document.addEventListener('keydown', onEscape);
  const wide = typeof matchMedia === 'function' ? matchMedia('(min-width: 1100px)') : undefined;
  wide?.addEventListener?.('change', renderColumnButtons);

  applySettings();
  renderHeader();
  renderNavigation();
  void (async () => {
    if (library.singleFile !== undefined) {
      await openNote(library.singleFile);
    } else {
      // A big folder takes a moment, and an empty list would look like lost notes.
      const slow = setTimeout(() => list.showMessage('Reading your notes…'), 250);
      await Promise.all([attempt('The library could not be read.', refresh), restoreSession()]);
      clearTimeout(slow);
      renderHeader();
      void renderList();
      void startPlugins();
      void learnWords();
    }
    // One note too: the main window can change it.
    stopWatch = await library.watch?.(onDiskChange).catch((error: unknown) => {
      console.warn('OneMark: changes by other programs will not show', error);
      return undefined;
    });
    if (destroyed) stopWatch?.();
  })();

  return {
    workspace,
    run,
    openNote: (path) => openNote(path),
    importFiles,
    async importText(text) {
      await createNote(scope.kind === 'folder' ? scope.value : '', 'Untitled.md', text);
      await settle(currentPath());
    },
    onSystemTheme: applyColours,
    openLink: openAppLink,
    async destroy() {
      await workspace.flushSaves();
      destroyed = true;
      plugins?.destroy();
      voice.stop();
      quickNotes?.close();
      clearTimeout(pluginRefresh);
      clearTimeout(fullRead);
      stopWatch?.();
      stopTabs();
      stopSwipe();
      stopFingers();
      stopTrackpad();
      stopColumnSwipe();
      wide?.removeEventListener?.('change', renderColumnButtons);
      stopPull();
      findBar.close();
      clearTimeout(infoTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('keydown', onEscape);
      preview?.destroy();
      workspace.destroy();
      root.replaceChildren();
    },
  };
}
