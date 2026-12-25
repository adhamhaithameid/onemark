/** The second column: the notes of the chosen scope, with search and sort. */
import type { NoteRow } from '../note-index.js';
import { el, iconButton, onContextMenu, setLabel } from './dom.js';
import { icon } from './icons.js';
import { NOTE_DRAG_TYPE } from './navigation.js';
import { detectPlatform } from './shortcuts.js';
import { wireRowSwipe } from './touch.js';

/** Rows added per step while the reader scrolls. */
const PAGE = 60;

export interface NoteListHooks {
  onOpen(path: string): void;
  onEdit(path: string): void;
  onPin(paths: string[]): void;
  onDelete(paths: string[]): void;
  onMove(paths: string[]): void;
  onArchive(paths: string[]): void;
  onExport(paths: string[]): void;
  /** An arrow key leaves the list for the library or the note. */
  onLeave(to: 'library' | 'note'): void;
  onMenu(note: NoteRow, x: number, y: number): void;
  onSearch(text: string): void;
  onNew(): void;
  onSort(button: HTMLElement): void;
  onShowNavigation(): void;
}

export interface NoteListState {
  title: string;
  rows: NoteRow[];
  pinned: ReadonlySet<string>;
  current: string | undefined;
  /** What to say when there are no rows. */
  empty: string;
}

export interface NoteList {
  el: HTMLElement;
  render(state: NoteListState): void;
  /** Says something in place of the notes, until the next render. */
  showMessage(text: string): void;
  /** Marks the open note without a new query. */
  setCurrent(path: string | undefined): void;
  /** The open note, or the first one. */
  focusRow(): void;
  focusSearch(): void;
  search(): string;
  setSearch(text: string): void;
  /** Starts to choose several notes, with this one. */
  pick(path: string): void;
}

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', numberingSystem: 'latn' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long', numberingSystem: 'latn' });
const date = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', numberingSystem: 'latn' });

/** The time today, the weekday this week, else the date. */
export function noteDate(modifiedAt: number, now = Date.now()): string {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (modifiedAt >= midnight) return time.format(modifiedAt);
  if (modifiedAt >= midnight - 86_400_000) return 'Yesterday';
  if (modifiedAt >= midnight - 6 * 86_400_000) return weekday.format(modifiedAt);
  return date.format(modifiedAt);
}

/** A tap has no Cmd or Shift, so after the first note each tap chooses one. */
const isTouch = (e: MouseEvent): boolean => (e as PointerEvent).pointerType === 'touch';

export function createNoteList(hooks: NoteListHooks): NoteList {
  const title = el('h1', 'om-list-title');
  const input = el('input', 'om-search-input');
  input.type = 'search';
  input.placeholder = 'Search';
  input.setAttribute('aria-label', 'Search notes');
  input.setAttribute('autocorrect', 'off');
  input.spellcheck = false;
  const sort = iconButton('sort', 'Sort notes', () => hooks.onSort(sort));
  const navigation = iconButton('sidebar', 'Show folders and tags', () => hooks.onShowNavigation());
  navigation.classList.add('om-show-navigation');
  const list = el('div', 'om-rows');
  list.setAttribute('role', 'list');
  const empty = el('p', 'om-list-empty');
  const status = el('p', 'om-visually-hidden');
  status.setAttribute('role', 'status');
  const scroller = el('div', 'om-list-scroll', list, empty);

  // ── Several notes ─────────────────────────────────────────────────────
  let picked = new Set<string>();
  /** Where a range with Shift starts. */
  let anchor: string | undefined;
  const pickedCount = el('span', 'om-picked-count');
  pickedCount.setAttribute('role', 'status');
  const withPicked = (run: (paths: string[]) => void) => (): void => {
    const paths = pickedPaths();
    setPicked([]);
    run(paths);
  };
  const pinPicked = iconButton('pin', 'Pin', withPicked((paths) => hooks.onPin(paths)));
  const pickedBar = el(
    'div',
    'om-picked-bar',
    pickedCount,
    pinPicked,
    iconButton('folder', 'Move to folder', withPicked((paths) => hooks.onMove(paths))),
    iconButton('archive', 'Archive', withPicked((paths) => hooks.onArchive(paths))),
    iconButton('export', 'Export', withPicked((paths) => hooks.onExport(paths))),
    iconButton('trash', 'Delete', withPicked((paths) => hooks.onDelete(paths))),
    iconButton('close', 'Stop selecting', () => setPicked([])),
  );
  pickedBar.setAttribute('role', 'toolbar');
  pickedBar.setAttribute('aria-label', 'Selected notes');
  pickedBar.hidden = true;

  /** In the order of the list. */
  const pickedPaths = (): string[] => (state?.rows ?? []).map((row) => row.path).filter((path) => picked.has(path));
  function setPicked(paths: Iterable<string>): void {
    picked = new Set(paths);
    if (picked.size === 0) anchor = undefined;
    pickedBar.hidden = picked.size === 0;
    pickedCount.textContent = picked.size === 1 ? '1 note' : `${picked.size} notes`;
    const areAllPinned = [...picked].every((path) => state?.pinned.has(path));
    setLabel(pinPicked, areAllPinned ? 'Unpin' : 'Pin');
    list.querySelectorAll<HTMLElement>('.om-row').forEach(markPicked);
  }
  function markPicked(row: HTMLElement): void {
    // Without a selection a row is a plain button, not a switch.
    if (picked.size === 0) row.removeAttribute('aria-pressed');
    else row.setAttribute('aria-pressed', String(picked.has(row.dataset['path'] as string)));
  }
  function togglePicked(path: string): void {
    const next = new Set(picked);
    // The open note is where a first Cmd-click starts, as in Finder.
    if (picked.size === 0 && state?.current !== undefined && state.current !== path) next.add(state.current);
    if (!next.delete(path)) next.add(path);
    anchor = path;
    setPicked(next);
  }
  function pickRange(path: string): void {
    const paths = (state?.rows ?? []).map((row) => row.path);
    const from = Math.max(0, paths.indexOf(anchor ?? state?.current ?? path));
    const to = paths.indexOf(path);
    anchor ??= paths[from];
    setPicked(paths.slice(Math.min(from, to), Math.max(from, to) + 1));
  }
  /** Mac users make a right-click with Ctrl, so only Cmd counts there. */
  const isMac = detectPlatform() === 'mac';
  function onRowClick(e: MouseEvent, path: string): void {
    if (e.shiftKey) pickRange(path);
    else if (isMac ? e.metaKey : e.ctrlKey) togglePicked(path);
    else if (picked.size > 0 && isTouch(e)) togglePicked(path);
    else {
      setPicked([]);
      hooks.onOpen(path);
    }
  }
  const root = el(
    'section',
    'om-list',
    el(
      'header',
      'om-list-head',
      navigation,
      title,
      sort,
      iconButton('compose', 'New note', () => hooks.onNew()),
    ),
    el('label', 'om-search', icon('search'), input),
    scroller,
    pickedBar,
    status,
  );
  root.setAttribute('aria-label', 'Notes');

  let state: NoteListState | undefined;
  /** The row whose actions show. */
  let uncovered: { close(): void } | undefined;
  let shown = 0;

  function renderRow(note: NoteRow): HTMLElement {
    const heading = el('span', 'om-row-title', note.title);
    heading.dir = 'auto';
    const pinned = state?.pinned.has(note.path);
    const top = el('span', 'om-row-top', heading);
    if (pinned) {
      const mark = icon('pin');
      mark.classList.add('om-row-pin');
      top.append(mark);
    }
    const snippet = el('span', 'om-row-snippet', note.snippet || 'No text yet');
    snippet.dir = 'auto';
    const facts = [noteDate(note.modifiedAt)];
    if (note.tasksTotal > 0) facts.push(`${note.tasksDone} of ${note.tasksTotal} done`);
    const folder = note.path.split('/').slice(0, -1).pop();
    if (folder) facts.push(folder);
    const button = el('button', 'om-row', top, snippet, el('span', 'om-row-facts', facts.join(' · ')));
    button.type = 'button';
    button.dataset['path'] = note.path;
    if (pinned) button.setAttribute('aria-description', 'Pinned');
    if (note.path === state?.current) button.setAttribute('aria-current', 'true');
    button.draggable = true;
    button.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(NOTE_DRAG_TYPE, note.path);
      // Dropped in the editor, a note becomes a link to it.
      e.dataTransfer?.setData('text/plain', `[[${note.title}]]`);
    });
    markPicked(button);
    button.addEventListener('click', (e) => onRowClick(e, note.path));
    onContextMenu(button, (x, y) => hooks.onMenu(note, x, y));
    const action = (name: 'pin' | 'trash', label: string, run: (paths: string[]) => void): HTMLButtonElement => {
      const node = el('button', name === 'trash' ? 'om-danger' : '', icon(name), el('span', '', label));
      node.type = 'button';
      node.addEventListener('click', () => {
        swipe.close();
        run([note.path]);
      });
      return node;
    };
    const actions = (): HTMLElement =>
      el(
        'div',
        'om-row-actions',
        action('pin', pinned ? 'Unpin' : 'Pin', hooks.onPin),
        action('trash', 'Delete', hooks.onDelete),
      );
    const item = el('div', 'om-row-line', button);
    item.setAttribute('role', 'listitem');
    const swipe = wireRowSwipe(item, button, actions, () => {
      if (uncovered !== swipe) uncovered?.close();
      uncovered = swipe;
    });
    return item;
  }

  function showMore(count: number): void {
    const rows = state?.rows.slice(shown, shown + count) ?? [];
    shown += rows.length;
    list.append(...rows.map(renderRow));
  }

  scroller.addEventListener('scroll', () => {
    const left = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (left < 600 && shown < (state?.rows.length ?? 0)) showMore(PAGE);
  }, { passive: true });

  let timer: ReturnType<typeof setTimeout> | undefined;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => hooks.onSearch(input.value), 80);
  });

  /** Bear's keys on a selected note. */
  function onRowKey(e: KeyboardEvent, row: HTMLElement): boolean {
    const path = row.dataset['path'] as string;
    const isDelete = e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey));
    if (isDelete) {
      // A note outside the selection is deleted alone.
      const paths = picked.has(path) ? pickedPaths() : [path];
      setPicked([]);
      hooks.onDelete(paths);
    } else if (e.key.toLowerCase() === 'a' && (isMac ? e.metaKey : e.ctrlKey)) setPicked((state?.rows ?? []).map((row) => row.path));
    else if (e.metaKey || e.ctrlKey || e.altKey) return false;
    else if (e.key === 'Enter') hooks.onEdit(path);
    else if (e.key === 'ArrowLeft') hooks.onLeave('library');
    else if (e.key === 'ArrowRight') hooks.onLeave('note');
    else return false;
    return true;
  }

  root.addEventListener('keydown', (e) => {
    const rows = [...list.querySelectorAll<HTMLElement>('.om-row')];
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') rows[Math.min(rows.length - 1, index + 1)]?.focus();
    else if (e.key === 'ArrowUp' && index === 0) input.focus();
    else if (e.key === 'ArrowUp' && index > 0) rows[index - 1]?.focus();
    else if (index >= 0 && list.contains(e.target as Node) && onRowKey(e, rows[index] as HTMLElement)) {
      // done
    } else if (e.key === 'Enter' && e.target === input) {
      const first = state?.rows[0];
      if (first) hooks.onOpen(first.path);
    } else if (e.key === 'Escape' && picked.size > 0) setPicked([]);
    else if (e.key === 'Escape' && input.value !== '') {
      input.value = '';
      hooks.onSearch('');
    } else return;
    e.preventDefault();
  });

  function setCurrent(path: string | undefined): void {
    if (state) state = { ...state, current: path };
    for (const row of list.querySelectorAll<HTMLElement>('.om-row')) {
      if (row.dataset['path'] === path) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
  }

  /** What the rows show. The day is in it, because "Yesterday" moves. */
  const contentOf = ({ title, rows, pinned, empty }: NoteListState): string =>
    JSON.stringify([title, rows, [...pinned], empty, new Date().toDateString()]);
  let content = '';

  return {
    el: root,
    render(next) {
      // The library is read again each time the app comes to the front. The
      // same rows stay, with their focus and an open swipe.
      const nextContent = contentOf(next);
      if (nextContent === content) {
        setCurrent(next.current);
        return;
      }
      content = nextContent;
      const paths = new Set(next.rows.map((row) => row.path));
      if ([...picked].some((path) => !paths.has(path))) picked = new Set([...picked].filter((path) => paths.has(path)));
      const before = state;
      const focused = (document.activeElement as HTMLElement | null)?.dataset['path'];
      const hadFocus = list.contains(document.activeElement);
      const keep = before?.title === next.title ? Math.max(PAGE, shown) : PAGE;
      const scrollTop = before?.title === next.title ? scroller.scrollTop : 0;
      state = next;
      shown = 0;
      title.textContent = next.title;
      list.replaceChildren();
      showMore(keep);
      scroller.scrollTop = scrollTop;
      empty.hidden = next.rows.length > 0;
      empty.textContent = next.empty;
      setPicked(picked);
      if (input.value.trim() !== '') status.textContent = `${next.rows.length} notes found`;
      if (hadFocus && focused) list.querySelector<HTMLElement>(`[data-path="${CSS.escape(focused)}"]`)?.focus();
    },
    showMessage(text) {
      empty.hidden = false;
      empty.textContent = text;
    },
    setCurrent,
    pick: (path) => setPicked([...picked, path]),
    focusRow() {
      const row = list.querySelector<HTMLElement>('[aria-current]') ?? list.querySelector<HTMLElement>('.om-row');
      (row ?? input).focus();
    },
    focusSearch() {
      input.focus();
      input.select();
    },
    search: () => input.value,
    setSearch(text) {
      input.value = text;
    },
  };
}
