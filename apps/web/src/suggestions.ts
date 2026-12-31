/**
 * The rest of the word, or the next word, in grey after the cursor. Tab takes
 * it, Escape hides it, and every other key goes on as if it was not there.
 *
 * The grey text is beside the text that the browser edits and never in it:
 * a widget at the cursor made a fast letter land on its wrong side. It also
 * waits for a short pause, so a key press costs nothing.
 */
import { completionStatus } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { Prec, type EditorState, type Extension, type Transaction } from '@codemirror/state';
import { Direction, EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view';

/** Shorter than a pause to think, longer than the time between two quick letters. */
export const PAUSE = 80;

function isText(state: EditorState, position: number): boolean {
  for (let node = syntaxTree(state).resolveInner(position, -1); ; ) {
    if (/Code|HTML|URL|Link|FrontMatter/i.test(node.name)) return false;
    if (!node.parent) return true;
    node = node.parent;
  }
}

/** Only typing asks for a guess: after a click or a paste it would be in the way. */
const isTyping = (tr: Transaction): boolean => tr.isUserEvent('input.type') && !tr.isUserEvent('input.type.compose');

function guess(state: EditorState, suggest: (before: string) => string): string {
  const { main, ranges } = state.selection;
  if (ranges.length > 1 || !main.empty) return '';
  if (completionStatus(state) === 'active' || !isText(state, main.head)) return '';
  const line = state.doc.lineAt(main.head);
  // The grey text would cover what comes after the cursor.
  if (main.head < line.to) return '';
  return suggest(line.text.slice(-200));
}

/** `suggest` gives what to add after a text; an empty string gives nothing. */
export function suggestions(suggest: (before: string) => string): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      text = '';
      private readonly ghost = document.createElement('span');
      private timer: ReturnType<typeof setTimeout> | undefined;

      constructor(private readonly view: EditorView) {
        this.ghost.className = 'om-ghost';
        // A screen reader would read each guess after each letter.
        this.ghost.setAttribute('aria-hidden', 'true');
        this.ghost.hidden = true;
        // A phone has no Tab key: a tap takes it.
        this.ghost.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.take();
        });
        view.scrollDOM.append(this.ghost);
      }
      update(update: ViewUpdate): void {
        if (update.docChanged || update.selectionSet || (update.focusChanged && !update.view.hasFocus)) {
          this.hide();
          if (update.docChanged && update.transactions.some(isTyping)) this.timer = setTimeout(() => this.show(), PAUSE);
        } else if (this.text !== '') {
          if (completionStatus(update.state) === 'active') this.hide();
          else if (update.geometryChanged) this.place();
        }
      }
      destroy(): void {
        clearTimeout(this.timer);
        this.ghost.remove();
      }
      hide(): void {
        clearTimeout(this.timer);
        if (this.text === '') return;
        this.text = '';
        this.ghost.hidden = true;
      }
      private show(): void {
        this.text = guess(this.view.state, suggest);
        if (this.text === '') return;
        this.ghost.textContent = this.text;
        this.ghost.hidden = false;
        this.place();
      }
      private place(): void {
        const { view, ghost } = this;
        view.requestMeasure({
          key: this,
          read: () => {
            const { head } = view.state.selection.main;
            const at = view.coordsAtPos(head, -1);
            if (!at) return undefined;
            const { node } = view.domAtPos(head, -1);
            const { font, letterSpacing } = getComputedStyle(node instanceof Element ? node : (node.parentElement ?? view.contentDOM));
            const [box, text] = [view.scrollDOM.getBoundingClientRect(), view.contentDOM.getBoundingClientRect()];
            const isRtl = view.textDirectionAt(head) === Direction.RTL;
            return {
              font,
              letterSpacing,
              direction: isRtl ? 'rtl' : 'ltr',
              top: `${at.top - box.top + view.scrollDOM.scrollTop}px`,
              lineHeight: `${at.bottom - at.top}px`,
              // Up to the edge of the text: a longer guess ends in "…".
              maxWidth: `${Math.max(0, isRtl ? at.left - text.left : text.right - at.left)}px`,
              left: isRtl ? 'auto' : `${at.left - box.left + view.scrollDOM.scrollLeft}px`,
              right: isRtl ? `${box.left + view.scrollDOM.clientWidth - at.left - view.scrollDOM.scrollLeft}px` : 'auto',
            };
          },
          write: (style) => {
            // `font` sets the line height too, so it goes first.
            if (style) Object.assign(ghost.style, style);
          },
        });
      }
      take(): boolean {
        const { text, view } = this;
        if (text === '') return false;
        const { head } = view.state.selection.main;
        view.dispatch({ changes: { from: head, insert: text }, selection: { anchor: head + text.length }, userEvent: 'input.complete' });
        return true;
      }
    },
  );
  function dismiss(view: EditorView): boolean {
    const shown = view.plugin(plugin);
    if (!shown || shown.text === '') return false;
    shown.hide();
    return true;
  }
  const take = (view: EditorView): boolean => view.plugin(plugin)?.take() ?? false;
  return [plugin, Prec.highest(keymap.of([{ key: 'Tab', run: take }, { key: 'Escape', run: dismiss }]))];
}
