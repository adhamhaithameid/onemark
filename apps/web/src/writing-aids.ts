/**
 * Bear's writing aids: fold headings and nested lists, typewriter mode, and
 * the shortcuts for blocks that GitHub's toolbar does not have.
 */
import { moveLineDown, moveLineUp } from '@codemirror/commands';
import {
  codeFolding,
  foldAll,
  foldable,
  foldedRanges,
  foldEffect,
  foldKeymap,
  foldService,
  syntaxTree,
  unfoldAll,
  unfoldEffect,
} from '@codemirror/language';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType, type Command, type DecorationSet, type ViewUpdate } from '@codemirror/view';

import { insertTableHere, toggleHeading, toggleStrike, toggleTask } from './formatting.js';

export { foldAll, unfoldAll };

// ── Folding ─────────────────────────────────────────────────────────────

const headingLevel = (name: string): number => Number(/^(?:ATX|Setext)Heading(\d)$/.exec(name)?.[1] ?? 0);

/** A heading folds everything up to the next heading of its level. */
const foldHeadings = foldService.of((state, start, end) => {
  for (let node = syntaxTree(state).resolveInner(end, -1); node.from >= start; ) {
    const level = headingLevel(node.name);
    if (level > 0) {
      let last = node;
      for (let next = node.nextSibling; next; next = next.nextSibling) {
        const other = headingLevel(next.name);
        if (other > 0 && other <= level) break;
        last = next;
      }
      return last.to > end ? { from: end, to: last.to } : null;
    }
    if (!node.parent) break;
    node = node.parent;
  }
  return null;
});

/** The fold that starts on this line, or undefined. */
function foldOnLine(state: EditorState, from: number, to: number): { from: number; to: number } | undefined {
  let found: { from: number; to: number } | undefined;
  foldedRanges(state).between(from, to, (start, end) => {
    if (start >= from && start <= to) found = { from: start, to: end };
  });
  return found;
}

/** The arrow in the margin of a line that can fold. */
class FoldArrow extends WidgetType {
  constructor(readonly isFolded: boolean) {
    super();
  }
  override eq(other: FoldArrow): boolean {
    return other.isFolded === this.isFolded;
  }
  override ignoreEvent(): boolean {
    return true; // a click must not move the cursor
  }
  toDOM(view: EditorView): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'om-fold';
    button.tabIndex = -1; // Mod-' does it from the keyboard
    button.setAttribute('aria-label', this.isFolded ? 'Unfold' : 'Fold');
    button.setAttribute('aria-expanded', String(!this.isFolded));
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => {
      const line = view.state.doc.lineAt(view.posAtDOM(button));
      const folded = foldOnLine(view.state, line.from, line.to);
      const range = folded ?? foldable(view.state, line.from, line.to);
      if (range) view.dispatch({ effects: (folded ? unfoldEffect : foldEffect).of(range) });
    });
    return button;
  }
}

function foldArrows(view: EditorView): DecorationSet {
  const { state } = view;
  const arrows = [];
  for (const { from, to } of view.visibleRanges) {
    for (let position = from; position <= to; ) {
      const line = state.doc.lineAt(position);
      const isFolded = foldOnLine(state, line.from, line.to) !== undefined;
      if (isFolded || foldable(state, line.from, line.to)) {
        arrows.push(
          Decoration.line({ class: isFolded ? 'om-foldable om-folded' : 'om-foldable' }).range(line.from),
          Decoration.widget({ widget: new FoldArrow(isFolded), side: -1 }).range(line.from),
        );
      }
      position = line.to + 1;
    }
  }
  return Decoration.set(arrows, true);
}

const foldMargin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = foldArrows(view);
    }
    update(update: ViewUpdate): void {
      const hasNews =
        update.docChanged ||
        update.viewportChanged ||
        // A fold, or the parser reached more of the note.
        update.transactions.some((tr) => tr.effects.length > 0 || tr.reconfigured);
      if (hasNews) this.decorations = foldArrows(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Folds the section or the list that the cursor is in, or opens it. */
export const toggleFoldHere: Command = (view) => {
  const { state } = view;
  const { head } = state.selection.main;
  for (let number = state.doc.lineAt(head).number; number > 0; number--) {
    const line = state.doc.line(number);
    const folded = foldOnLine(state, line.from, line.to);
    const range = folded ?? foldable(state, line.from, line.to);
    if (!range || range.to < head) continue;
    view.dispatch({
      effects: (folded ? unfoldEffect : foldEffect).of(range),
      // Inside the fold nobody would see the cursor.
      selection: { anchor: Math.min(head, range.from) },
    });
    break;
  }
  return true;
};

// ── Blocks ──────────────────────────────────────────────────────────────

/** Puts the selected lines, or an empty line, in a code block. */
export const insertCodeBlock: Command = (view) => {
  const { from, to } = view.state.selection.main;
  const [first, last] = [view.state.doc.lineAt(from), view.state.doc.lineAt(to)];
  const text = view.state.sliceDoc(first.from, last.to);
  // A longer fence keeps the fences that are in the text.
  const longest = Math.max(2, ...[...text.matchAll(/^\s*(`{3,})/gm)].map((match) => match[1]!.length));
  const fence = '`'.repeat(longest + 1);
  view.dispatch({
    changes: { from: first.from, to: last.to, insert: `${fence}\n${text}\n${fence}` },
    selection: { anchor: first.from + fence.length }, // where the language goes
    userEvent: 'input',
  });
  return true;
};

/** A line between paragraphs. The empty line before it keeps the text a paragraph. */
export const insertRule: Command = (view) => {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const insert = line.text.trim() === '' ? '---\n' : '\n\n---\n';
  view.dispatch({ changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length }, userEvent: 'input' });
  return true;
};

/** A number in the text, and the cursor in the note at the end. */
export const insertFootnote: Command = (view) => {
  const { state } = view;
  const { to } = state.selection.main;
  const text = state.doc.toString();
  const next = Math.max(0, ...[...text.matchAll(/\[\^(\d+)\]/g)].map((match) => Number(match[1]))) + 1;
  const mark = `[^${next}]`;
  const isLastFootnote = /^\[\^[^\]]+\]:/.test(text.trimEnd().split('\n').at(-1) ?? '');
  const end = text.length;
  const gap = end === 0 || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? (isLastFootnote ? '' : '\n') : isLastFootnote ? '\n' : '\n\n';
  const definition = `${gap}${mark}: `;
  view.dispatch({
    changes: [
      { from: to, insert: mark },
      { from: end, insert: definition },
    ],
    selection: { anchor: end + mark.length + definition.length },
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
};

/** Ticks the task of the line, or makes the line a task. */
export const tickTask: Command = (view) => {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const box = /^(?:\s|>)*(?:[-*+]|\d{1,9}[.)])\s+\[([ xX])\]/.exec(line.text);
  if (!box) return toggleTask(view);
  const at = line.from + box[0].length - 2;
  view.dispatch({ changes: { from: at, to: at + 1, insert: box[1] === ' ' ? 'x' : ' ' }, userEvent: 'input' });
  return true;
};

// ── Dates ───────────────────────────────────────────────────────────────

export type DateForm = 'date' | 'dateTime' | 'short' | 'time';

const DATE_FORMS: Record<DateForm, Intl.DateTimeFormatOptions> = {
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  dateTime: { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' },
  short: { day: '2-digit', month: '2-digit', year: 'numeric' },
  time: { hour: '2-digit', minute: '2-digit' },
};

/** In the language and the order of the user, with the digits 0 to 9. */
export const writtenDate = (form: DateForm, when = new Date(), locale?: string): string =>
  new Intl.DateTimeFormat(locale, { ...DATE_FORMS[form], numberingSystem: 'latn' }).format(when);

export const insertDate =
  (form: DateForm): Command =>
  (view) => {
    view.dispatch(view.state.replaceSelection(writtenDate(form)), { userEvent: 'input' });
    return true;
  };

// ── Typewriter mode ─────────────────────────────────────────────────────

/** Keeps the line of the cursor in the middle while the keyboard moves it. */
const typewriter = (isOn: () => boolean): Extension =>
  EditorState.transactionExtender.of((tr) => {
    // A click shows the place that the user points at: that must not jump.
    const moves = ['input', 'delete', 'move', 'undo', 'redo', 'select'].some((event) => tr.isUserEvent(event));
    if (!isOn() || !moves || tr.isUserEvent('select.pointer') || tr.isUserEvent('move.drop')) return null;
    return { effects: EditorView.scrollIntoView(EditorSelection.cursor(tr.newSelection.main.head), { y: 'center' }) };
  });

export interface WritingAidsHooks {
  typewriter(): boolean;
  /** Mod-Enter: the user is done with the text. */
  done(): void;
}

export function writingAids(hooks: WritingAidsHooks): Extension {
  return [
    foldHeadings,
    codeFolding({ placeholderText: '…' }),
    foldMargin,
    typewriter(() => hooks.typewriter()),
    keymap.of([
      { key: "Mod-'", run: toggleFoldHere },
      { key: 'Mod-Alt-4', run: (v) => toggleHeading(v, 4) },
      { key: 'Mod-Alt-5', run: (v) => toggleHeading(v, 5) },
      { key: 'Mod-Alt-6', run: (v) => toggleHeading(v, 6) },
      { key: 'Mod-Shift-u', run: toggleStrike },
      { key: 'Mod-Alt-s', run: insertRule },
      { key: 'Mod-Alt-c', run: insertCodeBlock },
      { key: 'Mod-Alt-t', run: insertTableHere },
      { key: 'Mod-Alt-n', run: insertFootnote },
      { key: 'Mod-.', run: tickTask },
      { key: 'Mod-Alt-ArrowUp', run: moveLineUp },
      { key: 'Mod-Alt-ArrowDown', run: moveLineDown },
      {
        key: 'Mod-Enter',
        run: () => {
          hooks.done();
          return true;
        },
      },
      ...foldKeymap,
    ]),
  ];
}
