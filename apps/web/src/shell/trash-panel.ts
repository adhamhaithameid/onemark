/** The trash of the library: put back, delete for good, empty. */
import type { Trash, TrashItem } from '../trash.js';
import { el, iconButton } from './dom.js';
import { noteDate } from './note-list.js';
import { attempt, confirmDialog, showDialog } from './overlays.js';

export async function openTrashPanel(options: {
  trash: Trash;
  restore(item: TrashItem): Promise<void>;
  /** Something is gone for good. */
  onErase(): void;
}): Promise<void> {
  if (document.querySelector('.om-trash[open]')) return;
  const { trash, restore, onErase } = options;
  const rows = el('ul', 'om-trash-list');
  const empty = el('button', 'om-button om-button--danger', 'Empty the trash…');
  empty.type = 'button';
  const done = el('button', 'om-button om-button--primary', 'Done');
  done.type = 'button';
  const form = el('div', 'om-dialog-form', el('h2', '', 'Trash'), rows, el('div', 'om-dialog-actions', empty, done));
  let items: TrashItem[] = [];

  const nameOf = ({ name }: TrashItem): string => name.replace(/\.(?:md|markdown)$/i, '');
  const erase = async (gone: TrashItem[], title: string): Promise<void> => {
    if (!(await confirmDialog({ title, detail: 'You cannot undo this.', action: 'Delete for good', danger: true }))) return;
    await attempt('Not everything was deleted.', async () => {
      for (const item of gone) await trash.erase(item.id);
    });
    onErase();
    await draw();
  };

  function row(item: TrashItem): HTMLElement {
    const back = el('button', 'om-button', 'Put back');
    back.type = 'button';
    back.setAttribute('aria-label', `Put back ${nameOf(item)}`);
    back.addEventListener('click', () => {
      dialog.close();
      void restore(item);
    });
    const about = [
      ...(item.files === undefined ? [] : [item.files === 1 ? 'Folder with 1 file' : `Folder with ${item.files} files`]),
      ...(item.folder === '' ? [] : [`from ${item.folder}`]),
      `deleted ${noteDate(item.deletedAt)}`,
    ].join(' · ');
    const text = el('div', 'om-trash-text', el('span', '', nameOf(item)), el('small', '', about));
    text.dir = 'auto';
    return el('li', 'om-trash-row', text, back, iconButton('trash', `Delete ${nameOf(item)} for good`, () => void erase([item], `Delete ${nameOf(item)} for good?`)));
  }

  async function draw(): Promise<void> {
    items = await trash.list();
    empty.hidden = items.length === 0;
    rows.replaceChildren(...(items.length > 0 ? items.map(row) : [el('li', 'om-info-empty', 'The trash is empty.')]));
  }

  empty.addEventListener('click', () => void erase(items, items.length === 1 ? 'Delete 1 item for good?' : `Delete ${items.length} items for good?`));
  done.addEventListener('click', () => dialog.close());
  await draw();
  const { dialog } = showDialog(form, 'om-trash');
  done.focus();
}
