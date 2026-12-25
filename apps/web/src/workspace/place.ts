/**
 * The place in a note: which line of the text stands at which height. Each
 * view draws the note in another way, so a switch carries the line and not
 * the scroll position.
 *
 * The Read view has no line numbers. Both sides hold the same words in the
 * same order, so one walk from the top pairs each block with its line.
 */
import { EditorView } from '@codemirror/view';

/** A line of the note, with a fraction, and its height in the window. */
export interface Place {
  line: number;
  y: number;
}

interface Pair {
  line: number;
  element: Element;
}

const BLOCKS = 'h1, h2, h3, h4, h5, h6, p, li, tr, pre';
const KEY_LENGTH = 24;
/** A block that is not found this far down stays without a line. */
const MAX_STEP = 400;

/** Letters and digits only: no markers, no addresses of links, no tags. */
const plain = (text: string): string =>
  text
    .replace(/\]\([^)\n]*\)/g, ']')
    .replace(/<[^>\n]*>/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

function fits(line: string, key: string): boolean {
  if (key.length < 4 || line.length < 4) return line === key;
  return line.includes(key) || key.startsWith(line);
}

/** Pairs the blocks of a drawn page with the lines of its text. */
export function pairLines(source: string, page: ParentNode): Pair[] {
  const lines = source.split('\n').map(plain);
  const pairs: Pair[] = [];
  let next = 0;
  for (const element of page.querySelectorAll(BLOCKS)) {
    const key = plain(element.textContent ?? '').slice(0, KEY_LENGTH);
    if (key === '') continue;
    const last = pairs.at(-1);
    const from = last?.element.contains(element) ? last.line - 1 : next;
    const end = Math.min(lines.length, from + MAX_STEP);
    let at = from;
    while (at < end && !fits(lines[at] as string, key)) at++;
    if (at === end) continue;
    pairs.push({ line: at + 1, element });
    next = at + 1;
  }
  return pairs;
}

/** The value of `to` at `at`, between the two known points around it. */
function between(points: ReadonlyArray<readonly [number, number]>, at: number): number {
  let low = 0;
  while (low < points.length - 2 && (points[low + 1] as readonly [number, number])[0] <= at) low++;
  const [[x1, y1], [x2, y2]] = [points[low], points[low + 1]] as [[number, number], [number, number]];
  const part = x2 > x1 ? Math.max(0, Math.min(1, (at - x1) / (x2 - x1))) : 0;
  return y1 + part * (y2 - y1);
}

export interface PreviewPlaces {
  /** The place at the top of the page. */
  top(): Place;
  /** The height of a line in the window. */
  heightOf(line: number): number;
  /** Scrolls until the line has this height. */
  show(place: Place): void;
}

/** The places of the Read view. `source` is the text that it shows. */
export function createPreviewPlaces(pane: HTMLElement, source: () => string): PreviewPlaces {
  let known: { text: string; first: Element | null; count: number; pairs: Pair[] } | undefined;
  function pairs(): Pair[] {
    const [text, first, count] = [source(), pane.firstElementChild, pane.childElementCount];
    if (known?.text !== text || known.first !== first || known.count !== count || known.pairs.some(({ element }) => !element.isConnected)) {
      known = { text, first, count, pairs: pairLines(text, pane) };
    }
    return known.pairs;
  }
  /** Line and height in the page, from the first line to the last. */
  function points(): Array<[number, number]> {
    const top = pane.getBoundingClientRect().top - pane.scrollTop;
    const middle = pairs().map(({ line, element }): [number, number] => [line, element.getBoundingClientRect().top - top]);
    const lines = source().split('\n').length + 1;
    return [...(middle[0]?.[0] === 1 ? [] : [[1, 0] as [number, number]]), ...middle, [Math.max(lines, (middle.at(-1)?.[0] ?? 1) + 1), pane.scrollHeight]];
  }
  const paneTop = (): number => pane.getBoundingClientRect().top;
  return {
    top: () => ({ line: between(points().map(([line, height]) => [height, line]), pane.scrollTop), y: paneTop() }),
    heightOf: (line) => between(points(), line) - pane.scrollTop + paneTop(),
    show({ line, y }) {
      // Without a height there is nothing to scroll, and the place would be lost.
      if (pane.scrollHeight > 0) pane.scrollTop = between(points(), line) - (y - paneTop());
    },
  };
}

/** The cursor when it is on the screen, else the first line that is. */
export function placeInEditor(view: EditorView): Place {
  const box = view.scrollDOM.getBoundingClientRect();
  const { head } = view.state.selection.main;
  const cursor = view.coordsAtPos(head);
  if (cursor && cursor.top >= box.top && cursor.bottom <= box.bottom) return { line: view.state.doc.lineAt(head).number, y: cursor.top };
  const block = view.lineBlockAtHeight(box.top - view.documentTop);
  const part = block.height > 0 ? (box.top - view.documentTop - block.top) / block.height : 0;
  return { line: view.state.doc.lineAt(block.from).number + Math.max(0, Math.min(1, part)), y: box.top };
}

/** How long the heights of a page that just came on the screen settle, in ms. */
const SETTLE_TIME = 1200;

/**
 * Shows a place, and shows it again while late heights move it away: an editor
 * that was hidden only guesses them, and drawn tables come one by one. The
 * first touch of the user ends it.
 */
export function keepInEditor(view: EditorView, place: Place, moveCursor: boolean): void {
  showInEditor(view, place, moveCursor);
  const line = Math.max(1, Math.min(view.state.doc.lines, Math.floor(place.line)));
  const { doc } = view.state;
  const settled = performance.now() + SETTLE_TIME;
  let isTouched = false;
  const touched = ['wheel', 'pointerdown', 'keydown', 'touchstart'];
  const end = (): void => void (isTouched = true);
  for (const name of touched) view.scrollDOM.addEventListener(name, end, { passive: true, once: true });
  const check = (): void => {
    if (isTouched || view.state.doc !== doc || performance.now() > settled) {
      for (const name of touched) view.scrollDOM.removeEventListener(name, end);
      return;
    }
    const top = view.coordsAtPos(doc.line(line).from)?.top;
    const { scrollTop, scrollHeight, clientHeight } = view.scrollDOM;
    // At an end of the text it cannot come closer.
    const isAtEnd = top !== undefined && (top > place.y ? scrollTop + clientHeight >= scrollHeight - 1 : scrollTop <= 0);
    if (top === undefined || (Math.abs(top - place.y) > 4 && !isAtEnd)) showInEditor(view, place, false);
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

/** Puts a line at a height. `moveCursor` also starts the typing there. */
function showInEditor(view: EditorView, { line, y }: Place, moveCursor: boolean): void {
  const { doc } = view.state;
  const target = doc.line(Math.max(1, Math.min(doc.lines, Math.floor(line))));
  const yMargin = Math.max(0, y - view.scrollDOM.getBoundingClientRect().top);
  view.dispatch({
    ...(moveCursor ? { selection: { anchor: target.to } } : {}),
    effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin }),
  });
}
