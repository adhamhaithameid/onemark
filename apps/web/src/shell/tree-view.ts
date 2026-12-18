/**
 * Folder tree (onemark-4mr.2): a virtualised, fully keyboard-operable tree
 * over the TreeStorageProvider contract (mirrored locally in
 * `tree-types.ts`; the real provider arrives with the storage-v2 merge and
 * `tree-fake.ts` stands in until then).
 *
 * Features per acceptance: roving tabindex, type-ahead, inline rename,
 * drag-to-move, context menu (right-click, keyboard `Shift+F10`, and the
 * long-press touch path), and a bounded DOM window over any row count — 10k
 * nodes render ~40 rows.
 *
 * Markers (onemark-g61.10, ADR-0031): favourites and pins come from the
 * LibraryStore, keyed by (workspace id, path). The tree only reads them and
 * forwards its mutations — rename, move, delete, favourite, pin — through
 * the store's surgery API, so markers follow the files. Without a library
 * dependency the tree simply shows no markers.
 */

import type { LibraryStore } from '@onemark/storage';
import type { TreeEntry, TreeStorageProvider } from './tree-types.js';

const ROW_HEIGHT = 28;
const OVERSCAN = 8;
const TYPEAHEAD_RESET_MS = 500;
const LONG_PRESS_MS = 550;

/** One flat row of the rendered tree. */
export interface TreeRow {
  section: 'fav' | 'tree' | 'label';
  entry: TreeEntry | undefined;
  depth: number;
  expanded: boolean;
}

/** Flattens the DFS listing into visible rows honouring expanded folders. */
export function flattenRows(
  entries: TreeEntry[],
  expanded: ReadonlySet<string>,
  favourites: readonly string[],
  pinned: readonly string[] = [],
): TreeRow[] {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  // One pass: parent path -> children in the provider's own (folders-first)
  // order. Per-folder scanning would be O(n^2) at 10k nodes.
  const childrenOf = new Map<string, TreeEntry[]>();
  for (const entry of entries) {
    const parent = entry.path.split('/').slice(0, -1).join('/');
    const list = childrenOf.get(parent);
    if (list) list.push(entry);
    else childrenOf.set(parent, [entry]);
  }
  // Pins float their files to the top of their folder (ADR-0031), in pin
  // order (oldest first). The stable sort keeps the provider order below.
  const pinRank = new Map(pinned.map((path, index) => [path, index]));
  for (const list of childrenOf.values()) {
    list.sort((a, b) => (pinRank.get(a.path) ?? Number.POSITIVE_INFINITY) - (pinRank.get(b.path) ?? Number.POSITIVE_INFINITY));
  }
  const rows: TreeRow[] = [];
  if (favourites.length > 0) {
    rows.push({ section: 'label', entry: undefined, depth: 0, expanded: false });
    for (const path of favourites) {
      const entry = byPath.get(path);
      if (entry) rows.push({ section: 'fav', entry, depth: 0, expanded: false });
    }
  }
  const walk = (parentPath: string, depth: number): void => {
    for (const entry of childrenOf.get(parentPath) ?? []) {
      if (entry.kind === 'folder') {
        const isExpanded = expanded.has(entry.path);
        rows.push({ section: 'tree', entry, depth, expanded: isExpanded });
        if (isExpanded) walk(entry.path, depth + 1);
      } else {
        rows.push({ section: 'tree', entry, depth, expanded: false });
      }
    }
  };
  walk('', 0);
  return rows;
}

/** Pure windowing math: which row indexes are visible for a scroll offset. */
export function visibleWindow(
  scrollTop: number,
  viewportHeight: number,
  rowCount: number,
  rowHeight = ROW_HEIGHT,
  overscan = OVERSCAN,
): { first: number; last: number } {
  if (rowCount === 0 || viewportHeight <= 0) {
    // jsdom (no layout) and empty trees: a bounded probe window keeps the
    // component testable and the DOM bounded.
    return { first: 0, last: Math.min(rowCount, overscan * 4) - 1 };
  }
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(rowCount - 1, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan);
  return { first, last };
}

export interface TreeViewOptions {
  tree: TreeStorageProvider;
  container: HTMLElement;
  onOpen(entry: TreeEntry & { id: string }): void;
  onChanged?(): void;
  /**
   * The library store and the workspace the markers belong to
   * (onemark-g61.10). Without it the tree shows no favourites and no pins.
   */
  library?: { store: LibraryStore; workspaceId(): string };
}

export interface TreeViewHandle {
  refresh(): Promise<void>;
  destroy(): void;
}

interface MenuAction {
  id: string;
  label: string;
  run(): void;
  disabled?: boolean;
}

export function createTreeView(options: TreeViewOptions): TreeViewHandle {
  const { tree, container, onOpen } = options;

  container.classList.add('om-tree');
  container.setAttribute('role', 'tree');
  container.setAttribute('aria-label', 'Folder tree');
  const spacer = document.createElement('div');
  spacer.className = 'om-tree-spacer';
  const viewport = document.createElement('div');
  viewport.className = 'om-tree-viewport';
  viewport.append(spacer);
  container.append(viewport);

  let entries: TreeEntry[] = [];
  let rows: TreeRow[] = [];
  let activeIndex = 0;
  let expanded = new Set<string>();
  /** Marker paths of the attached workspace, in the store's list order. */
  let favourites: string[] = [];
  let pinnedOrder: string[] = [];
  let renaming: { index: number; input: HTMLInputElement } | undefined;
  let creating: { kind: 'file' | 'folder'; parentPath: string; input: HTMLInputElement } | undefined;
  let typeahead = '';
  let typeaheadTimer: ReturnType<typeof setTimeout> | undefined;
  let longPress: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | undefined;

  /** Reads the workspace's markers; a broken store must not break the tree. */
  async function loadMarkers(): Promise<void> {
    const library = options.library;
    if (!library) {
      favourites = [];
      pinnedOrder = [];
      return;
    }
    try {
      const workspace = library.workspaceId();
      const [favs, pins] = await Promise.all([
        library.store.listFavourites(workspace),
        library.store.listPinned(workspace),
      ]);
      favourites = favs.map((entry) => entry.path);
      pinnedOrder = pins.map((entry) => entry.path);
    } catch {
      favourites = [];
      pinnedOrder = [];
    }
  }

  /** Runs a marker write; without a library there is nothing to write to. */
  function withLibrary(operation: (store: LibraryStore, workspaceId: string) => Promise<unknown>): Promise<void> {
    const library = options.library;
    if (!library) return Promise.resolve();
    return operation(library.store, library.workspaceId()).then(() => undefined);
  }

  // ── Context menu ───────────────────────────────────────────────────────
  const menu = document.createElement('div');
  menu.className = 'om-tree-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  document.body.append(menu);
  let menuActions: MenuAction[] = [];

  function openMenu(x: number, y: number, entry: TreeEntry | undefined): void {
    const parentPath =
      entry === undefined
        ? ''
        : entry.kind === 'folder'
          ? entry.path
          : entry.path.split('/').slice(0, -1).join('/');
    const isFav = entry !== undefined && favourites.includes(entry.path);
    const isPinned = entry !== undefined && pinnedOrder.includes(entry.path);
    menuActions = [
      { id: 'new-file', label: 'New file…', run: () => startCreate('file', parentPath) },
      { id: 'new-folder', label: 'New folder…', run: () => startCreate('folder', parentPath) },
      {
        id: 'rename',
        label: 'Rename (F2)',
        disabled: entry === undefined,
        run: () => entry && startRename(entry.path),
      },
      {
        id: 'duplicate',
        label: 'Duplicate',
        disabled: entry === undefined,
        run: () => void mutate(() => tree.duplicatePath(entry!.path)),
      },
      // Marker actions exist only where the store exists: without a
      // library they would be silent no-ops (the desktop until its store).
      ...(options.library
        ? [
            {
              id: 'pin',
              label: isPinned ? 'Unpin' : 'Pin',
              disabled: entry?.kind !== 'file',
              run: () => {
                if (!entry || entry.kind !== 'file') return;
                void mutate(() =>
                  withLibrary((store, workspace) =>
                    isPinned ? store.unpin(workspace, entry.path) : store.pin(workspace, entry.path),
                  ),
                );
              },
            },
            {
              id: 'favourite',
              label: isFav ? 'Remove from favourites' : 'Add to favourites',
              disabled: entry?.kind !== 'file',
              run: () => {
                if (!entry || entry.kind !== 'file') return;
                void mutate(() =>
                  withLibrary((store, workspace) =>
                    isFav ? store.removeFavourite(workspace, entry.path) : store.addFavourite(workspace, entry.path),
                  ),
                );
              },
            },
          ]
        : []),
      {
        id: 'delete',
        label: 'Delete',
        disabled: entry === undefined,
        run: () => {
          if (!entry) return;
          const permanent = !tree.capabilities.canTrash;
          if (window.confirm !== undefined && window.confirm(permanent ? `Delete "${entry.name}" permanently?` : `Move "${entry.name}" to trash?`)) {
            void mutate(async () => {
              await tree.deleteToTrash(entry.path);
              await withLibrary((store, workspace) => store.deletePath(workspace, entry.path));
            });
          }
        },
      },
    ];
    menu.replaceChildren(
      ...menuActions.map((action) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.className = 'om-tree-menu-item';
        item.textContent = action.label;
        if (action.disabled) item.disabled = true;
        item.addEventListener('click', () => {
          closeMenu();
          action.run();
        });
        return item;
      }),
    );
    menu.hidden = false;
    // Keep the menu inside the viewport (long-press near screen edges).
    const width = 200;
    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`;
    menu.style.top = `${Math.max(4, y)}px`;
  }

  function closeMenu(): void {
    menu.hidden = true;
  }

  function onGlobalPointerDown(e: PointerEvent): void {
    if (!menu.hidden && !menu.contains(e.target as Node)) closeMenu();
  }
  document.addEventListener('pointerdown', onGlobalPointerDown);

  function onMenuKeydown(e: KeyboardEvent): void {
    if (menu.hidden) return;
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    if (e.key === 'Escape') {
      closeMenu();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === 'ArrowDown' ? Math.min(current + 1, items.length - 1) : Math.max(current - 1, 0);
      items[next]?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      (document.activeElement as HTMLButtonElement)?.click();
    }
  }
  document.addEventListener('keydown', onMenuKeydown);

  // ── Mutations ──────────────────────────────────────────────────────────
  async function mutate(operation: () => Promise<unknown>): Promise<void> {
    try {
      await operation();
      await refresh();
      options.onChanged?.();
    } catch (error) {
      // A rejected provider call (occupied target, self-move…) surfaces as a
      // status message instead of breaking the tree.
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  let statusReset: ReturnType<typeof setTimeout> | undefined;
  function setStatus(message: string): void {
    viewport.dataset['status'] = message;
    container.setAttribute('aria-live', 'polite');
    container.dataset['error'] = message;
    if (statusReset !== undefined) clearTimeout(statusReset);
    statusReset = setTimeout(() => {
      delete container.dataset['error'];
    }, 4000);
  }

  // ── Rename / create ────────────────────────────────────────────────────
  /** The inline input owns the keyboard: Enter commits, Escape cancels. */
  function wireInlineInput(input: HTMLInputElement, commit: () => void, cancel: () => void): void {
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') commit();
      else if (e.key === 'Escape') cancel();
    });
    input.addEventListener('blur', commit);
  }

  function startRename(path: string): void {
    const index = rows.findIndex((row) => row.entry?.path === path);
    if (index === -1) return;
    const row = rows[index]!;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'om-tree-rename';
    input.value = row.entry!.name;
    input.setAttribute('aria-label', 'Rename');
    renaming = { index, input };
    render();
    wireInlineInput(input, commitRename, cancelRename);
    input.focus();
    input.select();
  }

  function startCreate(kind: 'file' | 'folder', parentPath: string): void {
    expanded = new Set([...expanded, ...(parentPath === '' ? [] : [parentPath])]);
    creating = { kind, parentPath, input: document.createElement('input') };
    creating.input.type = 'text';
    creating.input.className = 'om-tree-rename';
    creating.input.setAttribute('aria-label', kind === 'file' ? 'New file name' : 'New folder name');
    wireInlineInput(creating.input, commitCreate, cancelCreate);
    void refresh().then(() => creating?.input.focus());
  }

  function cancelCreate(): void {
    creating = undefined;
    render();
  }

  // ── Rendering ──────────────────────────────────────────────────────────
  /** Re-flattens after any expansion/favourites change, then repaints. */
  function relayout(): void {
    rows = flattenRows(entries, expanded, favourites, pinnedOrder);
    if (activeIndex >= rows.length) activeIndex = Math.max(0, rows.length - 1);
    render();
  }

  function render(): void {
    const { first, last } = visibleWindow(viewport.scrollTop, viewport.clientHeight, rows.length);
    const fragment: HTMLElement[] = [];
    for (let i = first; i <= last; i += 1) {
      fragment.push(renderRow(i, rows[i]!));
    }
    if (creating) {
      fragment.push(renderCreateRow());
    }
    spacer.style.height = `${rows.length * ROW_HEIGHT}px`;
    spacer.replaceChildren(...fragment);
    if (renaming && document.activeElement !== renaming.input) renaming.input.focus();
  }

  function renderRow(index: number, row: TreeRow): HTMLElement {
    const el = document.createElement('div');
    el.className = 'om-tree-row';
    el.dataset['index'] = String(index);
    el.style.height = `${ROW_HEIGHT}px`;
    el.style.paddingLeft = `${row.depth * 16}px`;
    if (row.section === 'label') {
      el.className += ' om-tree-label';
      el.textContent = 'Favourites';
      return el;
    }
    if (renaming?.index === index) {
      // The rename input owns the row slot until it commits or cancels.
      el.append(renaming.input);
      return el;
    }
    const entry = row.entry!;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'om-tree-item';
    button.setAttribute('role', 'treeitem');
    button.setAttribute('aria-level', String(row.depth + 1));
    button.dataset['path'] = entry.path;
    button.draggable = true;
    if (row.section === 'fav') button.classList.add('om-tree-item--fav');
    if (index === activeIndex) {
      button.classList.add('om-tree-item--active');
      button.tabIndex = 0;
      button.setAttribute('aria-selected', 'true');
    } else {
      button.tabIndex = -1;
    }
    const name = document.createElement('span');
    name.className = 'om-tree-name';
    name.textContent = entry.name;
    button.append(name);
    if (entry.kind === 'folder') {
      button.dataset['kind'] = 'folder';
      button.setAttribute('aria-expanded', String(row.expanded));
      const arrow = document.createElement('span');
      arrow.className = 'om-tree-arrow';
      arrow.textContent = row.expanded ? '▾' : '▸';
      arrow.setAttribute('aria-hidden', 'true');
      button.prepend(arrow);
    }
    button.addEventListener('click', () => activate(index));
    button.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      activeIndex = index;
      render();
      openMenu(e.clientX, e.clientY, entry);
    });
    button.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/onemark-tree', entry.path);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    button.addEventListener('dragover', (e) => {
      if (entry.kind === 'folder') e.preventDefault();
    });
    button.addEventListener('drop', (e) => {
      if (entry.kind !== 'folder') return;
      e.preventDefault();
      const from = e.dataTransfer?.getData('text/onemark-tree');
      if (from && from !== entry.path) {
        void mutate(async () => {
          await tree.movePath(from, entry.path);
          await withLibrary((store, workspace) => store.movePath(workspace, from, entry.path));
        });
      }
    });
    // Long press opens the same context menu (onemark-4mr.8).
    button.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      const { clientX, clientY } = e;
      longPress = {
        timer: setTimeout(() => {
          longPress = undefined;
          activeIndex = index;
          render();
          openMenu(clientX, clientY, entry);
        }, LONG_PRESS_MS),
        x: clientX,
        y: clientY,
      };
    });
    button.addEventListener('pointermove', (e) => {
      if (longPress && (Math.abs(e.clientX - longPress.x) > 10 || Math.abs(e.clientY - longPress.y) > 10)) {
        clearTimeout(longPress.timer);
        longPress = undefined;
      }
    });
    const cancelPress = (): void => {
      if (longPress) {
        clearTimeout(longPress.timer);
        longPress = undefined;
      }
    };
    button.addEventListener('pointerup', cancelPress);
    button.addEventListener('pointercancel', cancelPress);
    el.append(button);
    return el;
  }

  function renderCreateRow(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'om-tree-row';
    el.style.height = `${ROW_HEIGHT}px`;
    el.style.paddingLeft = `${(creating!.parentPath === '' ? 0 : creating!.parentPath.split('/').length) * 16}px`;
    el.append(creating!.input);
    return el;
  }

  function commitRename(): void {
    const row = renaming && rows[renaming.index];
    const input = renaming?.input;
    renaming = undefined;
    if (row?.entry && input) {
      const newName = input.value.trim();
      if (newName !== '' && newName !== row.entry.name) {
        const oldPath = row.entry.path;
        void mutate(async () => {
          await tree.renamePath(oldPath, newName);
          // The markers follow the file (ADR-0031 surgery).
          await withLibrary((store, workspace) => store.renamePath(workspace, oldPath, newName));
        });
        return;
      }
    }
    render();
  }

  function cancelRename(): void {
    renaming = undefined;
    render();
  }

  function commitCreate(): void {
    const pending = creating;
    creating = undefined;
    if (!pending) return;
    const name = pending.input.value.trim();
    if (name === '') {
      render();
      return;
    }
    const path = pending.parentPath === '' ? name : `${pending.parentPath}/${name}`;
    void mutate(() => (pending.kind === 'file' ? tree.createFile(path, '') : tree.createFolder(path)));
  }

  // ── Activation + keyboard ──────────────────────────────────────────────
  function activate(index: number): void {
    const row = rows[index];
    if (!row?.entry) return;
    activeIndex = index;
    if (row.entry.kind === 'folder') {
      if (row.expanded) expanded.delete(row.entry.path);
      else expanded.add(row.entry.path);
      relayout();
    } else {
      render();
      onOpen({ ...row.entry, id: row.entry.path });
    }
  }

  function focusRow(index: number): void {
    const target = rows[index];
    if (!target) return;
    activeIndex = index;
    render();
    const button = spacer.querySelector<HTMLElement>(`.om-tree-row[data-index="${index}"] .om-tree-item`);
    button?.focus();
  }

  function typeaheadMatch(buffer: string): number {
    const query = buffer.toLowerCase();
    for (let step = 1; step <= rows.length; step += 1) {
      const index = (activeIndex + step) % rows.length;
      const name = rows[index]?.entry?.name.toLowerCase() ?? '';
      if (name.startsWith(query)) return index;
    }
    return -1;
  }

  function onKeydown(e: KeyboardEvent): void {
    if (renaming || creating) return; // the input owns the keyboard
    const last = rows.length - 1;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusRow(Math.min(activeIndex + 1, last));
        return;
      case 'ArrowUp':
        e.preventDefault();
        focusRow(Math.max(activeIndex - 1, 0));
        return;
      case 'Home':
        e.preventDefault();
        focusRow(0);
        return;
      case 'End':
        e.preventDefault();
        focusRow(last);
        return;
      case 'ArrowRight': {
        const row = rows[activeIndex];
        if (row?.entry?.kind === 'folder' && !row.expanded) {
          expanded.add(row.entry.path);
          relayout();
        } else {
          focusRow(Math.min(activeIndex + 1, last));
        }
        return;
      }
      case 'ArrowLeft': {
        const row = rows[activeIndex];
        if (row?.entry?.kind === 'folder' && row.expanded) {
          expanded.delete(row.entry.path);
          relayout();
          return;
        }
        // Collapse the nearest ancestor, or jump to the parent row.
        const path = row?.entry?.path ?? '';
        const parentPath = path.split('/').slice(0, -1).join('/');
        const parentIndex = rows.findIndex((r) => r.entry?.path === parentPath);
        focusRow(parentIndex === -1 ? 0 : parentIndex);
        return;
      }
      case 'Enter':
        e.preventDefault();
        activate(activeIndex);
        return;
      case 'F2':
        e.preventDefault();
        if (rows[activeIndex]?.entry) startRename(rows[activeIndex]!.entry!.path);
        return;
      case 'Delete':
      case 'Backspace':
        if (rows[activeIndex]?.entry) {
          openMenuFor(activeIndex);
        }
        return;
      case 'ContextMenu': {
        e.preventDefault();
        openMenuFor(activeIndex);
        return;
      }
      default:
        break;
    }
    if (e.shiftKey && e.key === 'F10') {
      e.preventDefault();
      openMenuFor(activeIndex);
      return;
    }
    // Type-ahead: printable single characters accumulate into a buffer.
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      typeahead += e.key.toLowerCase();
      if (typeaheadTimer !== undefined) clearTimeout(typeaheadTimer);
      typeaheadTimer = setTimeout(() => {
        typeahead = '';
      }, TYPEAHEAD_RESET_MS);
      const hit = typeaheadMatch(typeahead);
      if (hit !== -1) {
        e.preventDefault();
        focusRow(hit);
      }
    }
  }

  function openMenuFor(index: number): void {
    const row = rows[index];
    focusRow(index);
    const rect = spacer.getBoundingClientRect();
    openMenu(rect.left + 40, rect.top + Math.min(index, 10) * ROW_HEIGHT + 8, row?.entry);
  }

  // ── Drag onto the empty tree area moves to the root ────────────────────
  viewport.addEventListener('dragover', (e) => e.preventDefault());
  viewport.addEventListener('drop', (e) => {
    e.preventDefault();
    const from = e.dataTransfer?.getData('text/onemark-tree');
    if (from && from.includes('/')) void mutate(() => tree.movePath(from, ''));
  });

  container.addEventListener('keydown', onKeydown);
  viewport.addEventListener('scroll', () => render(), { passive: true });

  async function refresh(): Promise<void> {
    entries = await tree.listTree();
    await loadMarkers();
    rows = flattenRows(entries, expanded, favourites, pinnedOrder);
    if (activeIndex >= rows.length) activeIndex = Math.max(0, rows.length - 1);
    render();
  }

  return {
    refresh,
    destroy(): void {
      document.removeEventListener('pointerdown', onGlobalPointerDown);
      document.removeEventListener('keydown', onMenuKeydown);
      if (typeaheadTimer !== undefined) clearTimeout(typeaheadTimer);
      if (longPress) clearTimeout(longPress.timer);
      if (statusReset !== undefined) clearTimeout(statusReset);
      menu.remove();
      container.replaceChildren();
      container.classList.remove('om-tree');
    },
  };
}
