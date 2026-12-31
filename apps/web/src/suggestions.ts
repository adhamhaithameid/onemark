/**
 * The rest of the word, or the next word, in grey after the cursor. Tab takes
 * it, Escape hides it, and every other key goes on as if it was not there.
 */
import { completionStatus } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { Prec, StateEffect, StateField, type EditorState, type Extension, type Transaction } from '@codemirror/state';
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view';

const hide = StateEffect.define<null>();

class Ghost extends WidgetType {
  constructor(
    readonly text: string,
    readonly take: (view: EditorView) => boolean,
  ) {
    super();
  }
  override eq(other: Ghost): boolean {
    return other.text === this.text;
  }
  override ignoreEvent(): boolean {
    return true;
  }
  toDOM(view: EditorView): HTMLElement {
    const node = document.createElement('span');
    node.className = 'om-ghost';
    node.textContent = this.text;
    // A screen reader would read each guess after each letter.
    node.setAttribute('aria-hidden', 'true');
    // A phone has no Tab key: a tap takes it.
    node.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.take(view);
    });
    return node;
  }
}

function isText(state: EditorState, position: number): boolean {
  for (let node = syntaxTree(state).resolveInner(position, -1); ; ) {
    if (/Code|HTML|URL|Link|FrontMatter/i.test(node.name)) return false;
    if (!node.parent) return true;
    node = node.parent;
  }
}

/** Only typing asks for a guess: after a click or a paste it would be in the way. */
function guess(tr: Transaction, suggest: (before: string) => string): string {
  const { state } = tr;
  const { main, ranges } = state.selection;
  if (!tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose') || ranges.length > 1 || !main.empty) return '';
  if (completionStatus(state) === 'active' || !isText(state, main.head)) return '';
  const line = state.doc.lineAt(main.head);
  if (/^[\p{L}\p{M}\p{N}]/u.test(line.text.slice(main.head - line.from))) return '';
  return suggest(line.text.slice(Math.max(0, main.head - line.from - 200), main.head - line.from));
}

/** `suggest` gives what to add after a text; an empty string gives nothing. */
export function suggestions(suggest: (before: string) => string): Extension {
  const field = StateField.define<string>({
    create: () => '',
    update(value, tr) {
      if (tr.effects.some((effect) => effect.is(hide))) return '';
      if (tr.docChanged) return guess(tr, suggest);
      return tr.selection ? '' : value;
    },
    provide: (self) =>
      EditorView.decorations.compute([self], (state) => {
        const text = state.field(self);
        if (text === '') return Decoration.none;
        return Decoration.set(Decoration.widget({ widget: new Ghost(text, take), side: 1 }).range(state.selection.main.head));
      }),
  });
  function take(view: EditorView): boolean {
    const text = view.state.field(field, false) ?? '';
    if (text === '' || completionStatus(view.state) === 'active') return false;
    const { head } = view.state.selection.main;
    view.dispatch({ changes: { from: head, insert: text }, selection: { anchor: head + text.length }, userEvent: 'input.complete' });
    return true;
  }
  function dismiss(view: EditorView): boolean {
    if (!view.state.field(field, false)) return false;
    view.dispatch({ effects: hide.of(null) });
    return true;
  }
  return [field, Prec.highest(keymap.of([{ key: 'Tab', run: take }, { key: 'Escape', run: dismiss }]))];
}
