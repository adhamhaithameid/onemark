/**
 * Live view parser extensions (onemark-76u.11): the four GFM-adjacent
 * features that stock `@lezer/markdown` does not parse — GitHub alerts,
 * math, footnotes and emoji — wired into the same Lezer tree the
 * decorations read.
 *
 * Scope, on purpose (ADR-0027: when unsure, stay raw):
 *   - Alerts are NOT a parser extension. A blockquote whose first line is
 *     `> [!KIND]` is styled by the decoration logic (liveView.ts), which
 *     keeps the Lezer/comrak block agreement untouched: both see a quote.
 *   - Math covers inline `$…$` only. `$$` display blocks stay raw until
 *     comrak's math story is decided (the M5 known-gaps list records math
 *     as a gap; the agreement gate compares block structure).
 *   - Footnote definitions are single-line leaf blocks (`[^1]: text`).
 *     Multi-line bodies keep their continuation lines unparsed — the gate
 *     watches the block-agreement number, so any drift surfaces there.
 *
 * The extension is pure @lezer/markdown (`MarkdownConfig` objects), so the
 * same config works in the editor (`markdown({ extensions })`), in the
 * agreement gate (`markdownLanguage.parser.configure`), and in tests.
 */

import { Emoji, TaskList, type InlineContext, type MarkdownConfig, type MarkdownExtension } from '@lezer/markdown';
import { WidgetType } from '@codemirror/view';

import { toggleTaskMarkerAt } from './widgets.js';

/** Space, per the lezer markdown `space()` helper's set. */
function isSpace(ch: number): boolean {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12 || ch === 11;
}

/**
 * Inline math `$…$`, parsed eagerly (no delimiter pairing): scan forward for
 * the closing `$`, then commit the whole span. Eager beats `addDelimiter`
 * here — a pairing pass pairs `$`s across unrelated spans (prices, URLs),
 * which swallowed links in the axios README and cost the gate 60 points of
 * link recall before the fix. The span stays RAW unless every GitHub rule
 * holds (ADR-0027: when unsure, stay raw):
 *   - opening `$` has non-space on its right;
 *   - closing `$` has non-space on its left and no digit on its right;
 *   - `$$` display math stays raw (comrak has no math support either — the
 *     M5 known-gaps list records math as a gap);
 *   - the span contains no `](`, so link-shaped text is never math.
 * The content is not re-parsed as markdown (TeX is not markdown).
 */
const InlineMath: MarkdownConfig = {
  defineNodes: [{ name: 'InlineMath' }, { name: 'MathMark' }],
  parseInline: [
    {
      name: 'InlineMath',
      parse(cx: InlineContext, next: number, pos: number): number {
        if (next !== 36 /* $ */ || cx.char(pos + 1) === 36) return -1;
        if (isSpace(cx.char(pos + 1))) return -1;
        for (let i = pos + 1; i < cx.end; i++) {
          const ch = cx.char(i);
          if (ch === 92 /* backslash: skip the escaped character */) {
            i++;
            continue;
          }
          if (ch !== 36) continue;
          if (isSpace(cx.char(i - 1))) return -1; // closing rule violated: no pair
          if (cx.char(i + 1) === 36) return -1; // `$$` display math stays raw
          if (cx.char(i + 1) >= 48 && cx.char(i + 1) <= 57) return -1; // `$1` price follows
          const inner = cx.slice(pos + 1, i);
          if (inner.includes('](')) return -1; // link-shaped span: unsure
          return cx.addElement(
            cx.elt('InlineMath', pos, i + 1, [
              cx.elt('MathMark', pos, pos + 1),
              cx.elt('MathMark', i, i + 1),
            ]),
          );
        }
        return -1;
      },
    },
  ],
};

/** `[^label]` reference — checked against link syntax first. */
const FootnoteReference: MarkdownConfig = {
  defineNodes: [{ name: 'FootnoteReference' }, { name: 'FootnoteMark' }],
  parseInline: [
    {
      name: 'FootnoteReference',
      // Before "Link": a footnote reference is link-shaped (`[…]`).
      before: 'Link',
      parse(cx: InlineContext, next: number, pos: number): number {
        // 91 = `[`, 94 = `^`. Scan to a plain closing bracket, no nesting.
        if (next !== 91 || cx.char(pos + 1) !== 94) return -1;
        const slice = cx.slice(pos + 2, cx.end);
        const close = slice.indexOf(']');
        if (close < 1 || /\s/.test(slice.slice(0, close))) return -1;
        return cx.addElement(
          cx.elt('FootnoteReference', pos, pos + 2 + close + 1, [
            cx.elt('FootnoteMark', pos, pos + 2),
            cx.elt('FootnoteMark', pos + 2 + close, pos + 3 + close),
          ]),
        );
      },
    },
  ],
};

/** `[^label]: text` — a single-line leaf block (see the scope note above). */
const FootnoteDefinition: MarkdownConfig = {
  defineNodes: [{ name: 'FootnoteDefinition', block: true }],
  parseBlock: [
    {
      name: 'FootnoteDefinition',
      leaf(cx, leaf) {
        return /^\[\^[^\s\]]+\]:/.test(leaf.content)
          ? {
              nextLine: () => false,
              finish(cx, leaf) {
                cx.addLeafElement(leaf, cx.elt('FootnoteDefinition', leaf.start, leaf.start + leaf.content.length));
                return true;
              },
            }
          : null;
      },
    },
  ],
};

/**
 * The checkbox widget over a `TaskMarker` range (ADR-0032). Rendering is a
 * real `<input type=checkbox>`; clicking it rewrites exactly the ` `/`x`
 * character through widgets.ts's toggle (toDOM receives the live view, so
 * the handler needs no global). Failing DOM still leaves the raw `[ ]`
 * text in the document — fail safe per ADR-0027.
 */
export class TaskWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly pos: number) {
    super();
  }

  override eq(other: TaskWidget): boolean {
    return other.checked === this.checked && other.pos === this.pos;
  }

  override toDOM(view: import('@codemirror/view').EditorView): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'onemark-task-box';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.setAttribute('aria-label', 'Task complete');
    input.addEventListener('click', (e) => {
      e.preventDefault();
      // Toggle through the one-character command (widgets.ts).
      toggleTaskMarkerAt(view, this.pos);
    });
    wrap.append(input);
    return wrap;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

/** Short text shown in place of Markdown syntax: a bullet, an alert title. */
export class TextWidget extends WidgetType {
  constructor(readonly text: string, readonly className: string) {
    super();
  }

  override eq(other: TextWidget): boolean {
    return other.text === this.text && other.className === this.className;
  }

  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = this.className;
    span.textContent = this.text;
    return span;
  }
}

/** The bundle the Live view configures everywhere (editor, gate, tests). */
export const liveMarkdownExtension: MarkdownExtension = [
  Emoji,
  InlineMath,
  FootnoteReference,
  FootnoteDefinition,
  // ADR-0032: task checkboxes are widgets; TaskMarker drives them.
  TaskList,
];
