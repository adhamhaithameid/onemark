/**
 * Drawn blocks of the Live view: a table, an image, a diagram and a formula
 * show as in Read until the cursor enters. Then their Markdown shows.
 *
 * The drawing comes from the pipeline of Read (`DrawBlock`), sanitiser
 * included, so both views show the same. The text of the note never changes.
 *
 * CodeMirror takes decorations over several lines from a state field only.
 * The field knows the blocks of the whole note; the drawing starts when a
 * block comes near the screen.
 */
import { syntaxTree } from '@codemirror/language';
import { Prec, StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { addSizeHandle, HTML_IMAGE, withWidth } from './image-size.js';
import { Decoration, EditorView, keymap, WidgetType, type Command, type DecorationSet } from '@codemirror/view';

/** Draws Markdown as Read does. The element has no life of its own. */
export type DrawBlock = (markdown: string) => Promise<HTMLElement>;

interface Block {
  from: number;
  to: number;
  kind: 'table' | 'image' | 'diagram' | 'math' | 'embed';
}

interface Blocks {
  list: readonly Block[];
  /** `[label]: url` lines: a link in a table can need them. */
  references: string;
  decorations: DecorationSet;
}

/** A longer block stays text: it would cost seconds to draw. */
const MAX_LENGTH = 20_000;
/** Drawings that are kept, so that a block does not flash on each visit. */
const MAX_DRAWN = 100;

function kindOf(state: EditorState, node: { name: string; from: number; to: number }): Block['kind'] | undefined {
  if (node.to - node.from > MAX_LENGTH) return undefined;
  if (node.name === 'Table') return 'table';
  const first = state.doc.lineAt(node.from).text;
  if (node.name === 'FencedCode') {
    const language = /^ {0,3}(?:`{3,}|~{3,})\s*([\w-]+)/.exec(first)?.[1]?.toLowerCase();
    return language === 'mermaid' ? 'diagram' : language === 'math' ? 'math' : undefined;
  }
  if (node.name !== 'Paragraph' && node.name !== 'HTMLBlock') return undefined;
  const text = state.sliceDoc(node.from, node.to).trim();
  if (node.name === 'HTMLBlock') return HTML_IMAGE.test(text) ? 'image' : undefined;
  // Only images, or only one formula: text with an image in it stays text.
  if (/^(?:!\[[^\]\n]*\]\([^()\s]+(?:\s+"[^"\n]*")?\)\s*)+$/.test(text)) return 'image';
  if (/^!\[\[[^[\]\n]+\]\]$/.test(text)) return 'embed';
  return /^\$\$[^$]+\$\$$/.test(text) ? 'math' : undefined;
}

function findBlocks(state: EditorState): Pick<Blocks, 'list' | 'references'> {
  const list: Block[] = [];
  const references: string[] = [];
  // Blocks in a quote or a list keep their text: their lines have marks.
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === 'LinkReference') references.push(state.sliceDoc(node.from, node.to));
    const kind = kindOf(state, node);
    if (kind) list.push({ from: state.doc.lineAt(node.from).from, to: state.doc.lineAt(node.to).to, kind });
  }
  return { list, references: references.join('\n') };
}

/** Where a click in a drawn table goes: the end of that cell in the text. */
export function cellPosition(state: EditorState, from: number, row: number, column: number): number {
  const first = state.doc.lineAt(from).number;
  // The second line of the text has the dashes, and no row.
  const line = state.doc.line(Math.min(state.doc.lines, first + (row === 0 ? 0 : row + 1)));
  let cell = /^\s*\|/.test(line.text) ? -1 : 0;
  for (let i = 0; i < line.text.length; i++) {
    if (line.text[i] === '\\') i++;
    else if (line.text[i] === '|' && ++cell > column) {
      return line.from + line.text.slice(0, i).trimEnd().length;
    }
  }
  return line.to;
}

class DrawnBlock extends WidgetType {
  constructor(
    readonly source: string,
    readonly references: string,
    readonly kind: Block['kind'],
    readonly drawings: Drawings,
  ) {
    super();
  }
  private get key(): string {
    // A reference that this block does not use must not draw it again.
    return this.kind === 'table' && this.source.includes('][') ? `${this.source}\n\n${this.references}` : this.source;
  }
  override eq(other: DrawnBlock): boolean {
    return other.key === this.key;
  }
  override get estimatedHeight(): number {
    return this.drawings.heightOf(this.key) ?? this.source.split('\n').length * 30;
  }
  override ignoreEvent(): boolean {
    return true; // the listener below handles the click
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('div');
    box.className = `om-drawn om-drawn-${this.kind} markdown-body`;
    // The text holds the place until the drawing is there.
    const text = document.createElement('pre');
    text.textContent = this.source;
    box.append(text);
    void this.drawings.draw(this.key).then((drawing) => {
      if (!drawing) return; // it cannot be drawn: the text stays
      box.replaceChildren(...drawing.childNodes);
      this.addSize(box, view);
      view.requestMeasure({
        read: () => this.drawings.setHeight(this.key, box.offsetHeight),
      });
    });
    box.addEventListener('click', (event) => {
      event.preventDefault();
      const from = view.posAtDOM(box);
      const cell = (event.target as Element).closest('td, th');
      const row = cell?.closest('tr');
      const rows = row ? [...box.querySelectorAll('tr')].indexOf(row) : 0;
      const anchor = cell
        ? cellPosition(view.state, from, rows, (cell as HTMLTableCellElement).cellIndex)
        : from;
      view.dispatch({ selection: { anchor }, userEvent: 'select.pointer' });
      view.focus();
    });
    return box;
  }

  private addSize(box: HTMLElement, view: EditorView): void {
    const images = box.querySelectorAll('img');
    const [image] = images;
    if (!image || images.length > 1 || box.querySelector('.om-embed') || withWidth(this.source, 1) === null) return;
    const handle = addSizeHandle(image, (width) => {
      const from = view.posAtDOM(box);
      const insert = withWidth(this.source, width) as string;
      if (view.state.sliceDoc(from, from + this.source.length) !== this.source) return; // the note moved on
      this.drawings.focus = document.activeElement === handle ? insert : undefined;
      view.dispatch({ changes: { from, to: from + this.source.length, insert }, userEvent: 'input.size' });
    });
    // The changed picture is a new drawing: the keyboard stays on its handle.
    if (this.drawings.focus !== this.source) return;
    this.drawings.focus = undefined;
    handle.focus({ preventScroll: true });
  }
}

/** Draws each text once and gives out copies. */
class Drawings {
  private readonly drawn = new Map<string, Promise<HTMLElement | undefined>>();
  private readonly heights = new Map<string, number>();
  /** The picture whose handle gets the focus when it is drawn. */
  focus: string | undefined;
  constructor(private readonly drawBlock: DrawBlock) {}

  async draw(source: string): Promise<HTMLElement | undefined> {
    let drawing = this.drawn.get(source);
    if (!drawing) {
      drawing = this.drawBlock(source).catch(() => undefined);
      this.drawn.set(source, drawing);
      const oldest = this.drawn.keys().next().value;
      if (this.drawn.size > MAX_DRAWN && oldest !== undefined) this.drawn.delete(oldest);
    }
    return (await drawing)?.cloneNode(true) as HTMLElement | undefined;
  }
  heightOf(source: string): number | undefined {
    return this.heights.get(source);
  }
  setHeight(source: string, height: number): void {
    if (height > 0) this.heights.set(source, height);
  }
}

export function drawnBlocks(drawBlock: DrawBlock): Extension {
  const drawings = new Drawings(drawBlock);

  const isEntered = (state: EditorState, block: Block): boolean =>
    state.selection.ranges.some((range) => range.from <= block.to && range.to >= block.from);

  function decorate(state: EditorState, found: Pick<Blocks, 'list' | 'references'>): Blocks {
    const drawn: Range<Decoration>[] = found.list
      .filter((block) => !isEntered(state, block))
      .map(({ from, to, kind }) =>
        Decoration.replace({
          widget: new DrawnBlock(state.sliceDoc(from, to), found.references, kind, drawings),
          block: true,
        }).range(from, to),
      );
    return { ...found, decorations: Decoration.set(drawn) };
  }

  const field = StateField.define<Blocks>({
    create: (state) => decorate(state, findBlocks(state)),
    update(value, tr) {
      if (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
        return decorate(tr.state, findBlocks(tr.state));
      }
      if (!tr.selection) return value;
      // Most moves of the cursor enter and leave nothing.
      const isSame = value.list.every((block) => isEntered(tr.startState, block) === isEntered(tr.state, block));
      return isSame ? value : decorate(tr.state, value);
    },
    provide: (self) => EditorView.decorations.from(self, (value) => value.decorations),
  });

  /** The editor steps over a drawn block. An arrow key must go into it. */
  const enter =
    (forward: boolean): Command =>
    (view) => {
      const { main } = view.state.selection;
      if (!main.empty) return false;
      const next = view.moveVertically(main, forward).head;
      const passed = view.state.field(field).list.filter(({ from, to }) =>
        forward ? from > main.head && from <= next : to < main.head && to >= next,
      );
      const block = forward ? passed[0] : passed.at(-1);
      if (!block) return false;
      const anchor = forward ? block.from : view.state.doc.lineAt(block.to).from;
      view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select' });
      return true;
    };

  return [
    field,
    Prec.high(
      keymap.of([
        { key: 'ArrowDown', run: enter(true) },
        { key: 'ArrowUp', run: enter(false) },
      ]),
    ),
  ];
}
