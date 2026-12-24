/** Quick open and the command palette: one field, one list. */
import type { NoteRow } from '../note-index.js';
import { el } from './dom.js';
import { showDialog } from './overlays.js';

export interface PaletteEntry {
  label: string;
  detail?: string;
  run(): void;
}

/** Opens the palette. `find` answers the entries for what the user typed. */
export function openPalette(placeholder: string, find: (text: string) => Promise<PaletteEntry[]>): void {
  if (document.querySelector('.om-palette[open]')) return;
  const input = el('input', 'om-palette-input');
  input.type = 'text';
  input.placeholder = placeholder;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', placeholder);
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'om-palette-list');
  input.setAttribute('autocorrect', 'off');
  input.spellcheck = false;
  const list = el('div', 'om-palette-list');
  list.id = 'om-palette-list';
  list.setAttribute('role', 'listbox');
  const { dialog } = showDialog(el('div', '', input, list), 'om-palette');

  let entries: PaletteEntry[] = [];
  let active = 0;
  let turn = 0;

  function mark(): void {
    [...list.children].forEach((row, i) => row.setAttribute('aria-selected', String(i === active)));
    list.children[active]?.scrollIntoView?.({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', entries.length > 0 ? `om-palette-${active}` : '');
  }
  function run(index: number): void {
    const entry = entries[index];
    if (!entry) return;
    dialog.close();
    entry.run();
  }
  async function refresh(): Promise<void> {
    const current = ++turn;
    const found = await find(input.value.trim());
    if (current !== turn) return;
    entries = found;
    active = 0;
    list.replaceChildren(
      ...(entries.length === 0 ? [el('p', 'om-palette-empty', 'Nothing found')] : []),
      ...entries.map((entry, i) => {
        const row = el('div', 'om-palette-row', el('span', '', entry.label));
        if (entry.detail) row.append(el('span', 'om-palette-detail', entry.detail));
        row.id = `om-palette-${i}`;
        row.setAttribute('role', 'option');
        row.addEventListener('click', () => run(i));
        return row;
      }),
    );
    mark();
  }

  input.addEventListener('input', () => void refresh());
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') active = Math.min(entries.length - 1, active + 1);
    else if (e.key === 'ArrowUp') active = Math.max(0, active - 1);
    else if (e.key === 'Enter') run(active);
    else return;
    e.preventDefault();
    mark();
  });
  void refresh();
  input.focus();
}

export const noteEntry = (note: NoteRow, open: (path: string) => void): PaletteEntry => ({
  label: note.title,
  detail: note.path,
  run: () => open(note.path),
});
