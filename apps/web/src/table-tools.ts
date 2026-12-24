/** The keys of a table, and its buttons in the toolbar while the cursor is in one. */
import { Prec, type Extension } from '@codemirror/state';
import { keymap, ViewPlugin, type Command, type EditorView, type ViewUpdate } from '@codemirror/view';

import { icon, type IconName } from './shell/icons.js';
import {
  addTableColumn,
  addTableRow,
  alignTableColumn,
  deleteTableColumn,
  deleteTableRow,
  nextTableCell,
  previousTableCell,
  tableAsCsv,
  tableAsMarkdown,
  tableRowBelow,
  tableStart,
} from './table.js';

export interface TableToolsHooks {
  copy(text: string, said: string): void;
  /** Copies a table as HTML, made from its Markdown. */
  copyHtml(markdown: string): void;
}

export function tableTools(hooks: TableToolsHooks): Extension {
  const copyCsv: Command = (view) => {
    const csv = tableAsCsv(view.state);
    if (csv === undefined) return false;
    hooks.copy(csv, 'Table copied as CSV');
    return true;
  };
  const copyHtml: Command = (view) => {
    const markdown = tableAsMarkdown(view.state);
    if (markdown === undefined) return false;
    hooks.copyHtml(markdown);
    return true;
  };
  const buttons: ReadonlyArray<readonly [IconName, string, Command]> = [
    ['rowAdd', 'Add row below', addTableRow],
    ['columnAdd', 'Add column to the right', addTableColumn],
    ['rowRemove', 'Delete row', deleteTableRow],
    ['columnRemove', 'Delete column', deleteTableColumn],
    ['alignLeft', 'Align column left', alignTableColumn('left')],
    ['alignCenter', 'Align column to the centre', alignTableColumn('center')],
    ['alignRight', 'Align column right', alignTableColumn('right')],
    ['copy', 'Copy table as CSV', copyCsv],
    ['code', 'Copy table as HTML', copyHtml],
  ];

  function group(view: EditorView): HTMLElement {
    const box = document.createElement('span');
    box.className = 'om-table-buttons';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Table');
    for (const [name, label, run] of buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.append(icon(name));
      // The cursor stays in its cell.
      button.addEventListener('pointerdown', (e) => e.preventDefault());
      button.addEventListener('click', () => run(view));
      box.append(button);
    }
    return box;
  }

  /** A bar over the text would hide what is above the table. */
  const inToolbar = ViewPlugin.fromClass(
    class {
      private readonly buttons: HTMLElement;
      constructor(private readonly view: EditorView) {
        this.buttons = group(view);
        // The toolbar is made after the editor.
        queueMicrotask(() => this.place());
      }
      update(update: ViewUpdate): void {
        if (update.docChanged || update.selectionSet) this.place();
      }
      place(): void {
        const isWanted = tableStart(this.view.state) !== undefined;
        if (isWanted === this.buttons.isConnected) return;
        if (isWanted) this.view.dom.parentElement?.querySelector('.onemark-formatting-bar')?.append(this.buttons);
        else this.buttons.remove();
      }
      destroy(): void {
        this.buttons.remove();
      }
    },
  );

  return [
    inToolbar,
    Prec.high(
      keymap.of([
        { key: 'Tab', run: nextTableCell },
        { key: 'Shift-Tab', run: previousTableCell },
        { key: 'Enter', run: tableRowBelow },
        // Bear's keys on a Mac. Outside a table all of them keep their meaning.
        { key: 'Alt-Shift-ArrowDown', mac: 'Ctrl-Cmd-ArrowDown', run: addTableRow },
        { key: 'Alt-Shift-ArrowRight', mac: 'Ctrl-Cmd-ArrowRight', run: addTableColumn },
        { key: 'Alt-Shift-Backspace', mac: 'Ctrl-Cmd-Backspace', run: deleteTableRow },
        { key: 'Alt-Shift-Delete', mac: 'Ctrl-Shift-Cmd-Backspace', run: deleteTableColumn },
      ]),
    ),
  ];
}
