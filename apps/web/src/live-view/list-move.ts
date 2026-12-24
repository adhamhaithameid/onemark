/**
 * Moves a list item, with everything in it, to another place in a list.
 *
 * Only the lines of the item move. The item takes the indent and the marker
 * of the place where it lands, and numbered lists keep counting. When the
 * result is not certain, nothing moves (ADR-0027: a wrong guess may never
 * change the file).
 */
import { ensureSyntaxTree, type syntaxTree } from '@codemirror/language';
import { ChangeSet, type ChangeSpec, type EditorState, type TransactionSpec } from '@codemirror/state';

type Node = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>;

/** A place between items: before the item that starts at `item`, or after it. */
export interface Drop {
  side: 'before' | 'after';
  /** Where the marker of the item starts. */
  item: number;
}

/** The time that the parser may take for a drop, in milliseconds. */
const PARSE_TIME = 500;

/**
 * The tree of the whole note, or null when the parser needs longer. In a tree
 * that stops early an item ends too early, and a part of it would stay behind.
 */
const wholeTree = (state: EditorState) => ensureSyntaxTree(state, state.doc.length, PARSE_TIME);

/** The innermost list item at the position, or undefined. */
export function itemAt(state: EditorState, position: number): Node | undefined {
  for (let node: Node | null = wholeTree(state)?.resolveInner(position, 1) ?? null; node; node = node.parent) {
    if (node.name === 'ListItem') return node;
  }
  return undefined;
}

const nextItem = (node: Node, way: 'prevSibling' | 'nextSibling'): Node | null => {
  let other = node[way];
  while (other && other.name !== 'ListItem') other = other[way];
  return other;
};

/** The end of the last line of the item that has text. */
const endOf = (state: EditorState, item: Node): number =>
  state.doc.lineAt(item.from + state.sliceDoc(item.from, item.to).trimEnd().length).to;

/** The space before the marker, or undefined when something else is there: a quote, another marker. */
function indentOf(state: EditorState, item: Node): string | undefined {
  const line = state.doc.lineAt(item.from);
  const before = line.text.slice(0, item.from - line.from);
  return before.trim() === '' ? before : undefined;
}

const markerOf = (state: EditorState, item: Node): string => {
  const mark = item.getChild('ListMark');
  return mark ? state.sliceDoc(mark.from, mark.to) : '';
};

/** The first item in the lists of this item. */
export function firstChild(item: Node): Node | undefined {
  for (let node = item.firstChild; node; node = node.nextSibling) {
    if (node.name === 'BulletList' || node.name === 'OrderedList') return node.getChild('ListItem') ?? undefined;
  }
  return undefined;
}

export const isLast = (item: Node): boolean => nextItem(item, 'nextSibling') === null;

/** The item whose list holds this one. */
export const parentItem = (item: Node): Node | undefined => {
  const parent = item.parent?.parent;
  return parent?.name === 'ListItem' ? parent : undefined;
};

/** True when this item can move at all. */
export const canMove = (state: EditorState, item: Node): boolean => !state.readOnly && indentOf(state, item) !== undefined;

interface Numbers {
  /** The first number of the list. */
  start: number;
  /** 1, or 0 for a list that says `1.` on every line. */
  step: number;
}
function numbersOf(state: EditorState, item: Node): Numbers | undefined {
  if (item.parent?.name !== 'OrderedList') return undefined;
  const [first, second] = item.parent.getChildren('ListItem').map((node) => parseInt(markerOf(state, node), 10));
  return { start: first as number, step: second === first ? 0 : 1 };
}

/** Counts the list at `position` again. A longer number pushes its lines in. */
function renumber(state: EditorState, position: number, { start, step }: Numbers): ChangeSpec[] {
  const list = itemAt(state, position)?.parent;
  if (list?.name !== 'OrderedList') return [];
  const changes: ChangeSpec[] = [];
  list.getChildren('ListItem').forEach((item, index) => {
    const mark = item.getChild('ListMark') as Node;
    const old = state.sliceDoc(mark.from, mark.to - 1);
    const next = String(start + index * step);
    if (Number(old) === Number(next)) return;
    changes.push({ from: mark.from, to: mark.to - 1, insert: next });
    const more = ' '.repeat(Math.max(0, next.length - old.length));
    const indent = indentOf(state, item)?.length ?? 0;
    const last = state.doc.lineAt(endOf(state, item)).number;
    for (let n = state.doc.lineAt(item.from).number + 1; more !== '' && n <= last; n++) {
      const line = state.doc.line(n);
      if (line.text.trim() !== '') changes.push({ from: line.from + Math.min(indent, /^\s*/.exec(line.text)![0].length), insert: more });
    }
  });
  return changes;
}

/** The lines of the item, as they read at the new place. */
function rewritten(state: EditorState, item: Node, indent: string, marker: string): string {
  const old = markerOf(state, item);
  const oldIndent = indentOf(state, item) as string;
  const more = ' '.repeat(Math.max(0, marker.length - old.length));
  const [first, ...rest] = state.sliceDoc(item.from, endOf(state, item)).split('\n') as [string, ...string[]];
  const lines = rest.map((line) => {
    if (line.trim() === '') return line;
    return indent + more + (line.startsWith(oldIndent) ? line.slice(oldIndent.length) : line.trimStart());
  });
  return [indent + marker + first.slice(old.length), ...lines].join('\n');
}

/** The lines that go: the item, and the gap to one neighbour. */
function removal(state: EditorState, item: Node): { from: number; to: number } {
  const start = state.doc.lineAt(item.from).from;
  const next = nextItem(item, 'nextSibling');
  if (next) return { from: start, to: state.doc.lineAt(next.from).from };
  const previous = nextItem(item, 'prevSibling');
  return { from: previous ? endOf(state, previous) : Math.max(0, start - 1), to: endOf(state, item) };
}

/** True when empty lines are between the items of this list. */
function isLoose(state: EditorState, item: Node): boolean {
  const [first, second] = item.parent!.getChildren('ListItem');
  return !!first && !!second && state.doc.lineAt(second.from).number - state.doc.lineAt(endOf(state, first)).number > 1;
}

function countItems(state: EditorState, from: number, to: number): number {
  let count = 0;
  wholeTree(state)?.iterate({ from, to, enter: (node) => void (node.name === 'ListItem' && count++) });
  return count;
}

/** The change that moves the item at `from`, or null when it stays or cannot move. */
export function moveItem(state: EditorState, from: number, drop: Drop): TransactionSpec | null {
  const item = itemAt(state, from);
  const target = itemAt(state, drop.item);
  if (!item || !target || !canMove(state, item)) return null;
  if (target.from >= item.from && target.to <= item.to) return null;
  const beside = nextItem(target, drop.side === 'before' ? 'prevSibling' : 'nextSibling');
  if (beside?.from === item.from) return null; // it is there already
  const indent = indentOf(state, target);
  if (indent === undefined) return null;

  const block = rewritten(state, item, indent, markerOf(state, target));
  const gap = isLoose(state, target) ? '\n\n' : '\n';
  const at = drop.side === 'before' ? state.doc.lineAt(target.from).from : endOf(state, target);
  const moved = state.changes([
    removal(state, item),
    { from: at, insert: drop.side === 'before' ? block + gap : gap + block },
  ]);
  const middle = state.update({ changes: moved, filter: false }).state;
  // `-1` stays before the new text; from there its own length is known.
  const landed = moved.mapPos(at, -1) + (drop.side === 'before' ? 0 : gap.length) + indent.length;
  const [first, last] = [Math.min(item.parent!.from, target.parent!.from), Math.max(item.parent!.to, target.parent!.to)];
  // Text that becomes an item, or an item that becomes text, is a wrong move.
  if (countItems(state, first, last) !== countItems(middle, moved.mapPos(first, -1), moved.mapPos(last, 1))) return null;
  const isThere = itemAt(middle, landed);
  if (isThere?.from !== landed || isThere.parent?.name !== target.parent?.name) return null;

  const numbers = numbersOf(state, target);
  const counted = numbers ? renumber(middle, landed, numbers) : [];
  const left = nextItem(item, 'prevSibling') ?? nextItem(item, 'nextSibling');
  const leftNumbers = numbersOf(state, item);
  if (left && leftNumbers && item.parent!.from !== target.parent!.from) {
    counted.push(...renumber(middle, moved.mapPos(left.from, 1), leftNumbers));
  }
  const recount = ChangeSet.of(counted, middle.doc.length);

  const { head } = state.selection.main;
  const wasInside = head >= state.doc.lineAt(item.from).from && head <= endOf(state, item);
  const firstLineEnd = middle.doc.lineAt(landed).to;
  return {
    changes: moved.compose(recount),
    // The cursor goes with its item.
    ...(wasInside ? { selection: { anchor: recount.mapPos(firstLineEnd, 1) } } : {}),
    userEvent: 'move.drop',
  };
}
