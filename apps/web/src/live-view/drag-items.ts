/**
 * Drag a list item by its bullet, its number or its task box (Bear). A mouse
 * drags at once; a finger holds first, so that a scroll stays a scroll. A
 * line shows where the item lands, and further left is one level up.
 *
 * The keys for the same work: Alt and the up or down arrow, and Tab.
 */
import { foldedRanges, syntaxTree } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

import { canMove, firstChild, isLast, itemAt, moveItem, parentItem, type Drop } from './list-move.js';

/** Movement below this is a click. */
const SLOP = 4;
/** How long a finger holds before the item moves, in milliseconds. */
const HOLD = 350;
const HANDLES = '.ol-bullet, .onemark-task-box';

/** The start of the item whose handle is under the pointer. */
function grabbed(view: EditorView, event: PointerEvent): number | undefined {
  const { state } = view;
  const handle = (event.target as Element).closest<HTMLElement>(HANDLES);
  let at = handle ? view.posAtDOM(handle) : null;
  // A number, and the plain `-` on the line of the cursor. Too small for a finger.
  if (at === null && event.pointerType !== 'touch') {
    const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (position !== null) {
      const tree = syntaxTree(state);
      const isMark = ([1, -1] as const).some((side) => tree.resolveInner(position, side).name === 'ListMark');
      if (isMark) at = position;
    }
  }
  if (at === null) return undefined;
  const item = itemAt(state, at) ?? itemAt(state, Math.max(0, at - 1));
  return item && canMove(state, item) ? item.from : undefined;
}

/** The place between two items that the pointer means. */
function dropAt(view: EditorView, x: number, y: number): Drop | undefined {
  const { state } = view;
  const block = view.lineBlockAtHeight(y - view.documentTop);
  const line = state.doc.lineAt(block.from);
  let item = itemAt(state, line.from + (line.text.length - line.text.trimStart().length));
  if (!item) return undefined;
  const isFirstLine = state.doc.lineAt(item.from).number === line.number;
  if (isFirstLine && y - view.documentTop < (block.top + block.bottom) / 2) return { side: 'before', item: item.from };
  const child = firstChild(item);
  if (child) {
    let isFolded = false;
    foldedRanges(state).between(child.from, child.from, () => void (isFolded = true));
    if (!isFolded) return { side: 'before', item: child.from };
  }
  // Left of the marker means one level up, where the list ends.
  for (let up = parentItem(item); up && isLast(item) && x < (view.coordsAtPos(item.from)?.left ?? 0); up = parentItem(item)) item = up;
  return { side: 'after', item: item.from };
}

class ItemDrag {
  private from: number | undefined;
  private start = { x: 0, y: 0, id: -1 };
  private isDragging = false;
  private drop: Drop | undefined;
  private hold: ReturnType<typeof setTimeout> | undefined;
  private readonly line = document.createElement('div');

  constructor(private readonly view: EditorView) {
    this.line.className = 'om-drop-line';
    view.dom.addEventListener('pointerdown', this.onDown);
    // CodeMirror gets no events from a bullet, so this cannot be its handler.
    view.dom.addEventListener('mousedown', this.onMouseDown, true);
    // Not passive: while an item moves, the page must not scroll.
    view.dom.addEventListener('touchmove', this.onTouchMove, { passive: false });
    view.dom.addEventListener('contextmenu', this.onMenu);
  }

  update(update: { docChanged: boolean }): void {
    // The text changed under the pointer: its places are not true now.
    if (update.docChanged) this.stop();
  }
  destroy(): void {
    this.stop();
    this.view.dom.removeEventListener('pointerdown', this.onDown);
    this.view.dom.removeEventListener('mousedown', this.onMouseDown, true);
    this.view.dom.removeEventListener('touchmove', this.onTouchMove);
    this.view.dom.removeEventListener('contextmenu', this.onMenu);
  }

  private readonly onDown = (e: PointerEvent): void => {
    this.stop(); // a second finger ends it too
    if (e.button !== 0 || !e.isPrimary || e.shiftKey || e.metaKey || e.ctrlKey) return;
    this.from = grabbed(this.view, e);
    if (this.from === undefined) return;
    this.start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    if (e.pointerType === 'touch') this.hold = setTimeout(() => this.begin(), HOLD);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.stop);
    window.addEventListener('keydown', this.onKey, true);
  };
  /** Without this the browser and the editor select text while the item moves. */
  private readonly onMouseDown = (e: MouseEvent): void => {
    if (this.from === undefined) return;
    e.preventDefault();
    e.stopPropagation();
  };
  private begin(): void {
    this.isDragging = true;
    this.view.dom.classList.add('om-dragging-item');
    document.body.append(this.line);
    this.show(this.start.x, this.start.y);
  }
  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.start.id) return;
    if (!this.isDragging) {
      if (Math.hypot(e.clientX - this.start.x, e.clientY - this.start.y) <= SLOP) return;
      // A finger that moves before the hold ends scrolls the page.
      if (e.pointerType === 'touch') return this.stop();
      this.begin();
    }
    this.show(e.clientX, e.clientY);
  };
  private readonly onUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.start.id) return;
    const { view, from, drop, isDragging } = this;
    this.stop();
    if (!isDragging || from === undefined) {
      if (from !== undefined && e.pointerType !== 'touch') this.click(from, e.target as Element);
      return;
    }
    // The box under the pointer must not tick at the end of a drag.
    const swallow = (click: Event): void => {
      click.preventDefault();
      click.stopPropagation();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true));
    const change = drop && moveItem(view.state, from, drop);
    if (change) view.dispatch(change);
  };
  /** The press on a bullet did not reach the editor: put the cursor there. */
  private click(from: number, target: Element): void {
    if (target.closest('.onemark-task-box')) return;
    // The cursor goes before the marker: there it shows as text.
    this.view.dispatch({ selection: { anchor: from }, userEvent: 'select.pointer' });
    this.view.focus();
  }
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !this.isDragging) return;
    e.preventDefault();
    e.stopPropagation();
    this.stop();
  };
  private readonly onTouchMove = (e: TouchEvent): void => {
    if (!this.isDragging) return;
    e.preventDefault();
    e.stopPropagation();
  };
  private readonly onMenu = (e: Event): void => {
    if (this.isDragging) e.preventDefault(); // Android opens it after a long hold
  };

  /** Shows the line at the place, if the item can go there. */
  private show(x: number, y: number): void {
    const { view, from } = this;
    const drop = from === undefined ? undefined : dropAt(view, x, y);
    const isSame = drop !== undefined && drop.item === this.drop?.item && drop.side === this.drop.side;
    if (!isSame) this.drop = drop && moveItem(view.state, from as number, drop) ? drop : undefined;
    this.line.hidden = !this.drop;
    if (!this.drop) return;
    const item = itemAt(view.state, this.drop.item)!;
    const isBefore = this.drop.side === 'before';
    const mark = view.coordsAtPos(item.from, 1);
    const edge = isBefore ? mark : view.coordsAtPos(item.to, -1);
    if (!mark || !edge) return;
    const { right } = view.contentDOM.getBoundingClientRect();
    Object.assign(this.line.style, {
      left: `${mark.left}px`,
      top: `${isBefore ? edge.top : edge.bottom}px`,
      width: `${Math.max(0, right - mark.left)}px`,
    });
    // Near an edge, the next lines come into view.
    view.dispatch({ effects: EditorView.scrollIntoView(isBefore ? item.from : item.to, { yMargin: 48 }) });
  }
  private readonly stop = (): void => {
    clearTimeout(this.hold);
    this.from = this.drop = undefined;
    this.isDragging = false;
    this.line.remove();
    this.view.dom.classList.remove('om-dragging-item');
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.stop);
    window.removeEventListener('keydown', this.onKey, true);
  };
}

export const dragItems = (): Extension => ViewPlugin.fromClass(ItemDrag);
