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
import type { DocumentRef, StorageProvider } from '@onemark/storage';
import type { SessionTab, Workspace } from '../workspace.js';

export const NOTES_SESSION_KEY = 'onemark.notes.session';

export interface NotesShellOptions {
  workspace: Workspace;
  storage: StorageProvider;
  /** Shell root: chrome mounts here and `data-mode` lands on it. */
  root: HTMLElement;
  /** App-metadata store (localStorage in the app; injected for tests). */
  kv: KV;
  /** Wired by the entry: flips the shell back to Viewer. */
  onSwitchMode: () => void;
}

export interface NotesShellHandle {
  refreshLibrary(): Promise<void>;
  openPalette(): void;
  closePalette(): void;
  destroy(): void;
}

export async function mountNotesShell(options: NotesShellOptions): Promise<NotesShellHandle> {
  const { workspace, storage, root, kv, onSwitchMode } = options;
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
  sidebar.append(head, list, empty);
  root.append(sidebar);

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
        item.addEventListener('click', () => void workspace.openInTab(ref));
        return item;
      }),
    );
    empty.hidden = library.length > 0;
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

  function highlightActive(): void {
    rows.forEach((row, index) => {
      row.classList.toggle('om-palette-item--active', index === activeRow);
    });
  }

  function activateRow(row: HTMLButtonElement | undefined): void {
    row?.click();
    closePalette();
  }

  function renderRows(): void {
    const query = input.value.trim().toLowerCase();
    const files = library.filter((ref) => ref.name.toLowerCase().includes(query));
    const command = document.createElement('button');
    command.type = 'button';
    command.className = 'om-palette-item om-palette-command';
    command.textContent = 'Switch to Viewer mode';
    command.addEventListener('click', () => {
      closePalette();
      onSwitchMode();
    });
    rows = [command, ...files.map((ref) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'om-palette-item';
      row.textContent = ref.name;
      row.addEventListener('click', () => void workspace.openInTab(ref));
      return row;
    })];
    activeRow = 0;
    rowsBox.replaceChildren(...rows);
    highlightActive();
  }

  function openPalette(): void {
    if (!MODE_CONFIGS['notes'].quickOpen) return;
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
      if (palette.hidden) openPalette();
      else closePalette();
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

  const unbindSession = workspace.onTabsChanged(persistSession);

  await restoreSession();
  await refreshLibrary();
  persistSession();

  return {
    refreshLibrary,
    openPalette,
    closePalette,
    destroy(): void {
      unbindSession();
      document.removeEventListener('keydown', onKeydown);
      sidebar.remove();
      palette.remove();
      delete root.dataset['mode'];
    },
  };
}
