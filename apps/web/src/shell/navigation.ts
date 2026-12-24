/**
 * The first column: what to show in the note list. Fixed filters, then the
 * folders and the tags as trees (Bear's nested tags, Obsidian's folders).
 */
import type { NoteOverview } from '../note-index.js';
import { el, onContextMenu } from './dom.js';
import { icon, type IconName } from './icons.js';

export type Scope =
  | { kind: 'all' | 'today' | 'tasks' | 'untagged' | 'pinned' }
  | { kind: 'folder' | 'tag'; value: string };

export const sameScope = (a: Scope, b: Scope): boolean =>
  a.kind === b.kind && ('value' in a ? a.value : '') === ('value' in b ? b.value : '');

export function scopeTitle(scope: Scope): string {
  switch (scope.kind) {
    case 'all': return 'All notes';
    case 'today': return 'Today';
    case 'tasks': return 'To do';
    case 'untagged': return 'Untagged';
    case 'pinned': return 'Pinned';
    case 'tag': return `#${scope.value}`;
    case 'folder': return scope.value.split('/').pop() as string;
  }
}

export interface NavigationHooks {
  onSelect(scope: Scope): void;
  onFolderMenu(path: string, x: number, y: number): void;
  onTagMenu(tag: string, x: number, y: number): void;
  onNewFolder(): void;
  onOpenCanvas(path: string): void;
  onCanvasMenu(path: string, x: number, y: number): void;
  onNewCanvas(): void;
  onOpenTrash(): void;
  /** The right arrow on a row without anything to open. */
  onLeave(): void;
  /** A note was dropped on a folder; the empty path is the library itself. */
  onDropNote(notePath: string, folder: string): void;
}

export const NOTE_DRAG_TYPE = 'text/onemark-note';

export interface NavigationState {
  overview: NoteOverview;
  folders: string[];
  /** Paths of the `.canvas` files. */
  canvases: string[];
  scope: Scope;
  pinnedNotes: number;
  pinnedTags: ReadonlySet<string>;
  /** The folder with the archive, when it has notes. */
  archive: string | undefined;
  /** Items in the trash of the library. */
  trashed: number;
  /** Only the notes with this tag show. */
  workspace: string | undefined;
}

export interface Navigation {
  el: HTMLElement;
  render(state: NavigationState): void;
}

/** Pinned tags first, each with the tags below it. */
export function byPin(tags: NoteOverview['tags'], pinned: ReadonlySet<string>): NoteOverview['tags'] {
  const isPinned = ({ tag }: { tag: string }): boolean => pinned.has(tag.split('/')[0] as string);
  return [...tags.filter(isPinned), ...tags.filter((tag) => !isPinned(tag))];
}

export function createNavigation(hooks: NavigationHooks): Navigation {
  const root = el('nav', 'om-nav-list');
  root.setAttribute('aria-label', 'Library');
  const open = new Set<string>(['folder', 'tag', 'canvas']);
  let last: NavigationState | undefined;

  function row(scope: Scope, label: string, symbol: IconName, count: number | undefined, depth = 0): HTMLElement {
    const button = el('button', 'om-nav-row', icon(symbol), el('span', 'om-nav-label', label));
    button.type = 'button';
    button.style.setProperty('--depth', String(depth));
    if (count) button.append(el('span', 'om-nav-count', String(count)));
    if (last && sameScope(last.scope, scope)) button.setAttribute('aria-current', 'true');
    button.addEventListener('click', () => hooks.onSelect(scope));
    return button;
  }

  function dropTarget(target: HTMLElement, folder: string): void {
    target.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes(NOTE_DRAG_TYPE)) return;
      e.preventDefault();
      target.dataset['drop'] = '';
    });
    target.addEventListener('dragleave', () => delete target.dataset['drop']);
    target.addEventListener('drop', (e) => {
      delete target.dataset['drop'];
      const note = e.dataTransfer?.getData(NOTE_DRAG_TYPE);
      if (!note) return;
      e.preventDefault();
      e.stopPropagation();
      hooks.onDropNote(note, folder);
    });
  }

  function chevron(key: string, label: string): HTMLButtonElement {
    const button = el('button', 'om-nav-chevron', icon('chevron'));
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-expanded', String(open.has(key)));
    button.addEventListener('click', () => {
      if (!open.delete(key)) open.add(key);
      if (last) render(last);
    });
    return button;
  }

  /** Rows for `a`, `a/b`, `a/b/c`; closed parents hide what is below. */
  function tree(kind: 'folder' | 'tag', items: Array<{ value: string; count?: number }>): HTMLElement[] {
    const values = items.map((item) => item.value);
    return items
      .filter(({ value }) =>
        value.split('/').slice(0, -1).every((_, i, all) => open.has(`${kind}:${all.slice(0, i + 1).join('/')}`)),
      )
      .map(({ value, count }) => {
        const parts = value.split('/');
        const isPinned = kind === 'tag' && last?.pinnedTags.has(value);
        const button = row({ kind, value }, parts.at(-1) as string, isPinned ? 'pin' : kind, count, parts.length - 1);
        if (kind === 'folder') {
          dropTarget(button, value);
          onContextMenu(button, (x, y) => hooks.onFolderMenu(value, x, y));
        } else {
          onContextMenu(button, (x, y) => hooks.onTagMenu(value, x, y));
        }
        const line = el('div', 'om-nav-line', button);
        if (values.some((other) => other.startsWith(`${value}/`))) {
          line.append(chevron(`${kind}:${value}`, `Show what is in ${value}`));
        }
        return line;
      });
  }

  function canvasRow(path: string): HTMLElement {
    const name = (path.split('/').pop() as string).replace(/\.canvas$/i, '');
    const button = el('button', 'om-nav-row', icon('canvas'), el('span', 'om-nav-label', name));
    button.type = 'button';
    button.title = path;
    button.addEventListener('click', () => hooks.onOpenCanvas(path));
    onContextMenu(button, (x, y) => hooks.onCanvasMenu(path, x, y));
    return el('div', 'om-nav-line', button);
  }

  function trashRow(count: number): HTMLElement {
    const button = el('button', 'om-nav-row', icon('trash'), el('span', 'om-nav-label', 'Trash'), el('span', 'om-nav-count', String(count)));
    button.type = 'button';
    button.addEventListener('click', () => hooks.onOpenTrash());
    return button;
  }

  /** The plus sign beside the name of a group. */
  function addButton(label: string, run: () => void): HTMLElement {
    const button = el('button', 'om-nav-add', icon('plus'));
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', run);
    return button;
  }

  function group(key: 'folder' | 'tag' | 'canvas', title: string, rows: HTMLElement[], action?: HTMLElement): HTMLElement {
    const head = el('div', 'om-nav-head', chevron(key, `Show ${title.toLowerCase()}`), el('h2', '', title));
    if (action) head.append(action);
    const section = el('section', 'om-nav-group', head);
    if (open.has(key)) section.append(...rows);
    return section;
  }

  function render(state: NavigationState): void {
    last = state;
    const { overview, folders, scope, workspace } = state;
    // The scope can point below a closed parent: open the way to it.
    if ('value' in scope) {
      const parts = scope.value.split('/');
      for (let i = 1; i < parts.length; i++) open.add(`${scope.kind}:${parts.slice(0, i).join('/')}`);
    }
    const focused = root.contains(document.activeElement)
      ? [...root.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement)
      : -1;
    const all = row({ kind: 'all' }, workspace === undefined ? 'All notes' : `#${workspace}`, 'notes', overview.notes);
    dropTarget(all, '');
    root.replaceChildren(
      el(
        'section',
        'om-nav-group',
        all,
        row({ kind: 'today' }, 'Today', 'today', undefined),
        row({ kind: 'tasks' }, 'To do', 'todo', overview.openTasks),
        // In a workspace every note has a tag, and its folders are not the point.
        ...(workspace === undefined ? [row({ kind: 'untagged' }, 'Untagged', 'untagged', overview.untagged)] : []),
        ...(state.archive !== undefined ? [row({ kind: 'folder', value: state.archive }, 'Archive', 'archive', undefined)] : []),
        ...(state.pinnedNotes > 0 ? [row({ kind: 'pinned' }, 'Pinned', 'pin', workspace === undefined ? state.pinnedNotes : undefined)] : []),
        ...(state.trashed > 0 && workspace === undefined ? [trashRow(state.trashed)] : []),
      ),
      ...(workspace === undefined
        ? [group('folder', 'Folders', tree('folder', folders.map((value) => ({ value }))), addButton('New folder', () => hooks.onNewFolder()))]
        : []),
      ...(workspace === undefined
        ? [group('canvas', 'Canvases', state.canvases.map(canvasRow), addButton('New canvas', () => hooks.onNewCanvas()))]
        : []),
      ...(overview.tags.length > 0
        ? [group('tag', 'Tags', tree('tag', byPin(overview.tags, state.pinnedTags).map(({ tag, count }) => ({ value: tag, count }))))]
        : []),
    );
    // Rendering replaced the focused row: keep the keyboard where it was.
    if (focused >= 0) root.querySelectorAll('button')[focused]?.focus({ preventScroll: true });
  }

  root.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // Right opens a closed folder or tag, else goes on to the notes.
      const line = (e.target as HTMLElement).closest('.om-nav-line, .om-nav-head');
      const toggle = line?.querySelector<HTMLElement>('.om-nav-chevron');
      const isOpen = toggle?.getAttribute('aria-expanded') === 'true';
      if (toggle && isOpen === (e.key === 'ArrowLeft')) toggle.click();
      else if (e.key === 'ArrowRight') hooks.onLeave();
      e.preventDefault();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...root.querySelectorAll<HTMLElement>('.om-nav-row')];
    const index = rows.indexOf(document.activeElement as HTMLElement);
    rows[Math.max(0, Math.min(rows.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    e.preventDefault();
  });

  return { el: root, render };
}
