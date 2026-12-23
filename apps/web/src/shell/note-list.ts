/** The second column: the notes of the chosen scope, with search and sort. */
import type { NoteRow } from '../note-index.js';
import { el, iconButton, onContextMenu } from './dom.js';
import { icon } from './icons.js';
import { NOTE_DRAG_TYPE } from './navigation.js';

/** Rows added per step while the reader scrolls. */
const PAGE = 60;

export interface NoteListHooks {
  onOpen(path: string): void;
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
  /** Marks the open note without a new query. */
  setCurrent(path: string | undefined): void;
  focusSearch(): void;
  search(): string;
  setSearch(text: string): void;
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
    status,
  );
  root.setAttribute('aria-label', 'Notes');

  let state: NoteListState | undefined;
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
    button.addEventListener('click', () => hooks.onOpen(note.path));
    onContextMenu(button, (x, y) => hooks.onMenu(note, x, y));
    const item = el('div', '', button);
    item.setAttribute('role', 'listitem');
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

  root.addEventListener('keydown', (e) => {
    const rows = [...list.querySelectorAll<HTMLElement>('.om-row')];
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') rows[Math.min(rows.length - 1, index + 1)]?.focus();
    else if (e.key === 'ArrowUp' && index === 0) input.focus();
    else if (e.key === 'ArrowUp' && index > 0) rows[index - 1]?.focus();
    else if (e.key === 'Enter' && e.target === input) {
      const first = state?.rows[0];
      if (first) hooks.onOpen(first.path);
    } else if (e.key === 'Escape' && input.value !== '') {
      input.value = '';
      hooks.onSearch('');
    } else return;
    e.preventDefault();
  });

  return {
    el: root,
    render(next) {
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
      if (input.value.trim() !== '') status.textContent = `${next.rows.length} notes found`;
      if (hadFocus && focused) list.querySelector<HTMLElement>(`[data-path="${CSS.escape(focused)}"]`)?.focus();
    },
    setCurrent(path) {
      if (state) state = { ...state, current: path };
      for (const row of list.querySelectorAll<HTMLElement>('.om-row')) {
        if (row.dataset['path'] === path) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
      }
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
