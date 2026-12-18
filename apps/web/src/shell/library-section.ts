/**
 * The library sections of the Notes sidebar (onemark-g61.10, ADR-0031):
 * Favourites (favourited order, oldest first) and Recents (most-recently-
 * opened first), one row per LibraryStore entry of the attached workspace.
 * Empty sections stay hidden. The store owns the semantics and the caps;
 * this module only renders rows and reports clicks.
 */

import type { LibraryStore } from '@onemark/storage';

export interface LibrarySectionOptions {
  store: LibraryStore;
  /** The workspace the rows belong to; re-read on every refresh. */
  workspaceId(): string;
  /** A row was clicked (the shell opens the document and records the open). */
  onOpen(path: string): void;
  /** Rows shown in the Recents section. Default 10. */
  recentsLimit?: number;
}

export interface LibrarySection {
  el: HTMLElement;
  /** Re-reads both lists from the store. */
  refresh(): Promise<void>;
}

function lastSegment(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? path : path.slice(index + 1);
}

export function createLibrarySection(options: LibrarySectionOptions): LibrarySection {
  const el = document.createElement('section');
  el.className = 'om-library';
  const favouritesHead = document.createElement('div');
  favouritesHead.className = 'om-sidebar-head';
  favouritesHead.textContent = 'Favourites';
  const favouritesList = document.createElement('div');
  favouritesList.className = 'om-library-list';
  const recentsHead = document.createElement('div');
  recentsHead.className = 'om-sidebar-head';
  recentsHead.textContent = 'Recents';
  const recentsList = document.createElement('div');
  recentsList.className = 'om-library-list';
  el.append(favouritesHead, favouritesList, recentsHead, recentsList);

  function renderRows(
    list: HTMLElement,
    head: HTMLElement,
    kind: 'fav' | 'recent',
    paths: readonly string[],
  ): void {
    const empty = paths.length === 0;
    head.hidden = empty;
    list.hidden = empty;
    list.replaceChildren(
      ...paths.map((path) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'om-library-row';
        row.dataset['kind'] = kind;
        row.dataset['path'] = path;
        row.textContent = lastSegment(path);
        row.addEventListener('click', () => options.onOpen(path));
        return row;
      }),
    );
  }

  async function refresh(): Promise<void> {
    // A broken store must not break the shell: the sections just stay
    // hidden (the tree applies the same rule to its marker reads).
    let favourites: Awaited<ReturnType<LibraryStore['listFavourites']>>;
    let recents: Awaited<ReturnType<LibraryStore['listRecent']>>;
    try {
      const workspace = options.workspaceId();
      [favourites, recents] = await Promise.all([
        options.store.listFavourites(workspace),
        options.store.listRecent(workspace, options.recentsLimit ?? 10),
      ]);
    } catch {
      renderRows(favouritesList, favouritesHead, 'fav', []);
      renderRows(recentsList, recentsHead, 'recent', []);
      return;
    }
    renderRows(favouritesList, favouritesHead, 'fav', favourites.map((entry) => entry.path));
    renderRows(recentsList, recentsHead, 'recent', recents.map((entry) => entry.path));
  }

  void refresh();
  return { el, refresh };
}
