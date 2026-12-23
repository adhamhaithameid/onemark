/**
 * The slash / block menu (onemark-76u.6). Typing "/" at the start of a line
 * (or after whitespace) opens a block menu — headings, table, lists, task,
 * quote, code block, divider. Arrow keys move, Enter or Tab accepts,
 * Escape closes; every item is also a real button, so touch works.
 *
 * Accepting replaces the "/query" text with the block's GFM syntax. The
 * table item hands off to table.ts's insertTable, so the inserted table is
 * pipe-aligned. This module loads lazily (loaded by editing.ts on the first
 * "/" trigger) — the Viewer entry never pays for it.
 */

import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import { insertTable } from './table.js';
import { writtenDate, type DateForm } from './writing-aids.js';

interface SlashItem {
  label: string;
  kind: 'prefix' | 'table' | 'code' | 'divider' | 'date';
  prefix?: string;
  date?: DateForm;
}

const ITEMS: SlashItem[] = [
  { label: 'Heading 1', kind: 'prefix', prefix: '# ' },
  { label: 'Heading 2', kind: 'prefix', prefix: '## ' },
  { label: 'Heading 3', kind: 'prefix', prefix: '### ' },
  { label: 'Table', kind: 'table' },
  { label: 'Bullet list', kind: 'prefix', prefix: '- ' },
  { label: 'Numbered list', kind: 'prefix', prefix: '1. ' },
  { label: 'Task', kind: 'prefix', prefix: '- [ ] ' },
  { label: 'Quote', kind: 'prefix', prefix: '> ' },
  { label: 'Code block', kind: 'code' },
  { label: 'Divider', kind: 'divider', prefix: '---\n' },
  { label: 'Date', kind: 'date', date: 'date' },
  { label: 'Date and time', kind: 'date', date: 'dateTime' },
  { label: 'Short date', kind: 'date', date: 'short' },
  { label: 'Time', kind: 'date', date: 'time' },
];

interface SlashState {
  /** Position of the "/" that opened the menu. */
  trigger: number;
  query: string;
  selected: number;
}

const setOpen = StateEffect.define<{ trigger: number }>();
const close = StateEffect.define<null>();
const select = StateEffect.define<number>();

const slashField = StateField.define<SlashState | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setOpen)) return { trigger: e.value.trigger, query: '', selected: 0 };
      if (e.is(close)) return null;
      if (e.is(select) && value) return { ...value, selected: e.value };
    }
    if (!value) return null;
    if (!tr.docChanged && !tr.selection) return value;
    const head = tr.state.selection.main.head;
    if (head <= value.trigger || head > value.trigger + 1 + value.query.length + 40) return null;
    const ch = tr.startState.sliceDoc(Math.max(0, head - 1), head);
    if (ch === ' ' || ch === '\n') return null; // ended the word: close
    return { ...value, query: tr.state.sliceDoc(value.trigger + 1, head) };
  },
});

function matches(item: SlashItem, query: string): boolean {
  return item.label.toLowerCase().startsWith(query.toLowerCase());
}

/** Accept the selected item: replace "/query" with the block syntax. */
function accept(view: EditorView, value: SlashState): void {
  const item = ITEMS.filter((i) => matches(i, value.query))[value.selected];
  if (!item) return;
  view.dispatch({ changes: { from: value.trigger, to: value.trigger + 1 + value.query.length, insert: '' } });
  const at = value.trigger;
  if (item.kind === 'table') {
    insertTable(view, 3, 3);
  } else if (item.kind === 'code') {
    view.dispatch({ changes: { from: at, insert: '```\n\n```' }, selection: { anchor: at + 4 } });
  } else {
    const insert = item.date ? writtenDate(item.date) : (item.prefix ?? '');
    view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length } });
  }
}

function buildMenuDom(view: EditorView, value: SlashState, onClose: () => void): HTMLElement {
  const box = document.createElement('div');
  box.className = 'onemark-slash-menu';
  box.setAttribute('role', 'listbox');
  box.setAttribute('aria-label', 'Insert block');
  const items = ITEMS.filter((i) => matches(i, value.query));
  items.forEach((item, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', i === value.selected ? 'true' : 'false');
    b.textContent = item.label;
    // Keep the writer's selection; commands run through the view.
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      accept(view, { ...value, selected: i });
      onClose();
    });
    box.append(b);
  });
  return box;
}

/** The lazy slash-menu extension set (loaded on the first "/" trigger). */
export function slashFeature(): Extension[] {
  let dom: HTMLElement | null = null;
  const syncDom = (view: EditorView, value: SlashState | null): void => {
    if (value) {
      const fresh = buildMenuDom(view, value, () => view.dispatch({ effects: close.of(null) }));
      // Anchor the menu under the "/" trigger. Without a measurable layout
      // (tests), the CSS default (top: 2em, left: 0) stands.
      try {
        const coords = view.coordsAtPos(value.trigger);
        const rect = view.dom.getBoundingClientRect();
        if (coords) {
          fresh.style.left = `${Math.max(0, coords.left - rect.left)}px`;
          fresh.style.top = `${coords.bottom - rect.top + 4}px`;
        }
      } catch {
        // measurement unavailable; keep the theme's static position
      }
      if (dom) dom.replaceWith(fresh);
      else view.dom.append(fresh);
      dom = fresh;
    } else if (dom) {
      dom.remove();
      dom = null;
    }
  };
  const onKeyDown = (event: KeyboardEvent, view: EditorView): boolean => {
    const value = view.state.field(slashField, false);
    if (!value) return false;
    const items = ITEMS.filter((i) => matches(i, value.query));
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      view.dispatch({ effects: select.of(items.length ? (value.selected + 1) % items.length : 0) });
      return true;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      view.dispatch({ effects: select.of(items.length ? (value.selected + items.length - 1) % items.length : 0) });
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (!items.length) return false;
      event.preventDefault();
      accept(view, value);
      view.dispatch({ effects: close.of(null) });
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      view.dispatch({ effects: close.of(null) });
      return true;
    }
    return false;
  };
  return [
    slashField,
    EditorView.updateListener.of((u) => {
      syncDom(u.view, u.state.field(slashField));
    }),
    EditorView.domEventHandlers({
      // A click anywhere outside the menu closes it.
      mousedown(event, view) {
        const target = event.target as Node;
        if (dom && !dom.contains(target)) {
          view.dispatch({ effects: close.of(null) });
        }
        return false;
      },
      keydown: onKeyDown,
    }),
    EditorView.theme({
      '.onemark-slash-menu': {
        position: 'absolute', zIndex: '30', background: 'var(--om-surface-raised)', border: '1px solid var(--om-border)',
        borderRadius: '6px', boxShadow: 'var(--om-shadow-md)', padding: '4px',
        minWidth: '180px', maxHeight: '260px', overflow: 'auto', top: '2em', left: '0',
      },
      '.onemark-slash-menu button': {
        display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'transparent',
        padding: '6px 10px', font: 'inherit', fontSize: '13px', cursor: 'pointer', borderRadius: '4px',
        color: 'var(--om-text)', touchAction: 'manipulation',
      },
      '.onemark-slash-menu button[aria-selected="true"]': { background: 'color-mix(in srgb, var(--om-primary) 14%, transparent)' },
    }),
  ];
}

/**
 * Open the menu for a "/" right before the cursor (called by editing.ts
 * after the lazy load). No-op unless the trigger shape matches.
 */
export function openAtCursor(view: EditorView): boolean {
  const head = view.state.selection.main.head;
  const ch = view.state.sliceDoc(Math.max(0, head - 1), head);
  const line = view.state.doc.lineAt(head);
  const lineText = line.text.slice(0, head - line.from);
  if (ch !== '/' || !/^\s*\/$/.test(lineText)) return false;
  view.dispatch({ effects: setOpen.of({ trigger: head - 1 }) });
  return true;
}
