/**
 * The canvas: cards on an endless page, with lines between them.
 *
 * Mouse: drag the page or scroll to move, Ctrl and scroll or a pinch to zoom,
 * double-click for a new card. Touch: one finger moves, two zoom. Everything
 * that a drag does has a button or a key too: arrows move the chosen cards,
 * Shift and arrows change the size, and Connect asks for the second card.
 */
import { fitCamera, zoomCamera } from '../shell/graph-view.js';
import type { Camera } from '../shell/graph-paint.js';
import { el, iconButton } from '../shell/dom.js';
import { showDialog } from '../shell/overlays.js';
import { cardContent, cardName, contentKey, webLink, type CardSources } from './canvas-cards.js';
import {
  addNodes,
  changeEdges,
  changeNodes,
  connect,
  curveBetween,
  edgeCurve,
  newId,
  removeItems,
  SIDES,
  sidePoint,
  sideTowards,
  withGroupContent,
  type Canvas,
  type CanvasNode,
  type Curve,
  type Point,
  type Side,
} from './canvas-file.js';

export interface CanvasHooks extends CardSources {
  save(canvas: Canvas): void;
  openNote(path: string): void;
  /** A `[[link]]` in a card. */
  follow(target: string, heading?: string): void;
  /** Asks before a page opens in the browser. */
  openLink(url: string): void;
  /** Lets the user choose a file of the library. */
  pickFile(onPick: (path: string) => void): void;
  /** Asks for one line of text; null when the user stops. */
  ask(question: string, value: string): Promise<string | null>;
  onClose(): void;
}

const SVG = 'http://www.w3.org/2000/svg';
const COLOURS = ['1', '2', '3', '4', '5', '6'];
const COLOUR_NAMES = ['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Purple'];
const CARD = { width: 260, height: 140 };
const MIN_SIZE = 60;
/** Movement below this is a click. */
const SLOP = 4;

/** A preset, or a hex value. Anything else in the file must not reach a style. */
export const cssColour = (color: string | undefined): string | undefined =>
  color && COLOURS.includes(color) ? `var(--om-canvas-${color})` : color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : undefined;

type Drag =
  | { kind: 'page' }
  | { kind: 'cards'; before: Canvas; ids: ReadonlySet<string>; dx: number; dy: number }
  | { kind: 'size'; before: Canvas; id: string; dx: number; dy: number }
  | { kind: 'line'; from: CanvasNode; side: Side; at: Point };

export interface CanvasView {
  /** The file changed in another program. */
  replace(canvas: Canvas): void;
  close(): void;
}

export function openCanvas(name: string, start: Canvas, hooks: CanvasHooks): CanvasView {
  let canvas = start;
  let camera: Camera = { x: 0, y: 0, scale: 1 };
  let chosen: ReadonlySet<string> = new Set();
  let connecting: string | undefined;
  const past: Canvas[] = [];
  let future: Canvas[] = [];
  const drawn = new Map<string, { box: HTMLElement; key: string }>();

  const lines = document.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'om-canvas-lines');
  lines.setAttribute('aria-hidden', 'true');
  const world = el('div', 'om-canvas-world');
  world.append(lines);
  const stage = el('div', 'om-canvas', world);
  stage.tabIndex = 0;
  stage.setAttribute('role', 'application');
  stage.setAttribute('aria-label', `Canvas ${name}. Tab goes from card to card.`);
  const said = el('p', 'om-visually-hidden');
  said.setAttribute('role', 'status');
  const hint = el('p', 'om-canvas-hint', 'Double-click for a card, or press the plus sign.');

  // ── Changes ───────────────────────────────────────────────────────────
  function commit(next: Canvas): void {
    if (next === canvas) return;
    past.push(canvas);
    future = [];
    set(next);
  }
  function set(next: Canvas): void {
    canvas = next;
    const ids = new Set([...canvas.nodes, ...canvas.edges].map((item) => item.id));
    chosen = new Set([...chosen].filter((id) => ids.has(id)));
    render();
    hooks.save(canvas);
  }
  function undo(): void {
    const before = past.pop();
    if (!before) return;
    future.push(canvas);
    set(before);
  }
  function redo(): void {
    const next = future.pop();
    if (!next) return;
    past.push(canvas);
    set(next);
  }
  function choose(ids: Iterable<string>): void {
    chosen = new Set(ids);
    render();
  }
  const nodeOf = (id: string | undefined): CanvasNode | undefined => canvas.nodes.find((node) => node.id === id);

  /** The middle of the window, on the page. */
  const middle = (): Point => toPage([stage.clientWidth / 2, stage.clientHeight / 2]);
  function toPage([x, y]: Point): Point {
    return [(x - camera.x) / camera.scale, (y - camera.y) / camera.scale];
  }
  function add(content: Partial<CanvasNode> & { type: string }, [x, y]: Point = middle()): CanvasNode {
    const node = { id: newId(), ...CARD, x: Math.round(x - CARD.width / 2), y: Math.round(y - CARD.height / 2), ...content };
    commit(addNodes(canvas, node));
    choose([node.id]);
    drawn.get(node.id)?.box.focus({ preventScroll: true });
    return node;
  }
  const addText = (at?: Point): void => edit(add({ type: 'text', text: '' }, at));
  function remove(): void {
    if (chosen.size === 0) return;
    commit(removeItems(canvas, chosen));
    stage.focus({ preventScroll: true });
  }
  /** A group around the chosen cards, below them. */
  function group(): void {
    const cards = canvas.nodes.filter((node) => chosen.has(node.id));
    const [left, top] = [Math.min(...cards.map((c) => c.x)), Math.min(...cards.map((c) => c.y))];
    const [right, bottom] = [Math.max(...cards.map((c) => c.x + c.width)), Math.max(...cards.map((c) => c.y + c.height))];
    if (cards.length === 0) return;
    const box = { x: left - 24, y: top - 24, width: right - left + 48, height: bottom - top + 48 };
    const node: CanvasNode = { id: newId(), type: 'group', label: '', ...box };
    commit({ ...canvas, nodes: [node, ...canvas.nodes] });
    choose([node.id]);
    void rename();
  }
  /** The name of a group or of a line. */
  async function rename(): Promise<void> {
    const [id] = chosen;
    const item = [...canvas.nodes, ...canvas.edges].find((other) => other.id === id);
    if (!item || chosen.size !== 1) return;
    const label = await hooks.ask('Name', item.label ?? '');
    if (label === null) return;
    commit(changeEdges(changeNodes(canvas, chosen, () => ({ label })), chosen, () => ({ label })));
  }
  function paint(color: string): void {
    const isSame = [...canvas.nodes, ...canvas.edges].filter((i) => chosen.has(i.id)).every((i) => i.color === color);
    const change = (): { color?: string } => ({ color: isSame ? undefined : color }) as { color?: string };
    commit(changeEdges(changeNodes(canvas, chosen, change), chosen, change));
  }

  // ── Edit and open ─────────────────────────────────────────────────────
  function edit(node: CanvasNode): void {
    const box = drawn.get(node.id)?.box;
    if (!box || node.type !== 'text') return;
    const field = el('textarea', 'om-card-field');
    field.value = node.text ?? '';
    field.dir = 'auto';
    field.setAttribute('aria-label', 'Text of the card, as Markdown');
    let isDone = false;
    const done = (): void => {
      if (isDone) return;
      isDone = true;
      field.remove();
      if (field.value !== (node.text ?? '')) commit(changeNodes(canvas, new Set([node.id]), () => ({ text: field.value })));
    };
    field.addEventListener('blur', done);
    field.addEventListener('keydown', (e) => {
      e.stopPropagation(); // the keys of the canvas would move the card
      if (e.key !== 'Escape' && !(e.key === 'Enter' && (e.metaKey || e.ctrlKey))) return;
      e.preventDefault(); // Escape would close the canvas
      done();
      drawn.get(node.id)?.box.focus({ preventScroll: true });
    });
    box.append(field);
    field.focus({ preventScroll: true });
  }
  function open(node: CanvasNode): void {
    if (node.type === 'text') edit(node);
    else if (node.type === 'group') {
      choose([node.id]);
      void rename();
    } else if (node.type === 'link') {
      const url = webLink(node.url);
      if (url) hooks.openLink(url);
    } else if (/\.(md|markdown)$/i.test(node.file ?? '')) {
      dialog.close();
      hooks.openNote(node.file as string);
    }
  }
  /** The second card of Connect. True when it was one. */
  function finishConnect(node: CanvasNode): boolean {
    const from = nodeOf(connecting);
    if (!from) return false;
    connecting = undefined;
    link(from, node);
    return true;
  }
  function link(from: CanvasNode, to: CanvasNode, fromSide?: Side): void {
    const sides = { fromSide: fromSide ?? sideTowards(from, [to.x, to.y]), toSide: sideTowards(to, [from.x, from.y]) };
    commit(connect(canvas, { fromNode: from.id, toNode: to.id, ...sides }));
    render();
  }
  function startConnect(): void {
    const [id] = chosen;
    if (!nodeOf(id)) return;
    connecting = id;
    said.textContent = 'Choose the card to connect to.';
    render();
  }

  // ── Drawing ───────────────────────────────────────────────────────────
  function cardBox(node: CanvasNode): HTMLElement {
    const box = el('div', `om-card om-card-${node.type}`, el('div', 'om-card-body'));
    box.dataset['id'] = node.id;
    box.tabIndex = 0;
    box.setAttribute('role', 'group');
    for (const side of SIDES) {
      const dot = el('span', 'om-card-dot');
      dot.dataset['side'] = side;
      box.append(dot);
    }
    box.append(el('span', 'om-card-corner'));
    return box;
  }
  function renderCard(node: CanvasNode, position: number): void {
    let card = drawn.get(node.id);
    if (!card) {
      card = { box: cardBox(node), key: '' };
      drawn.set(node.id, card);
      world.append(card.box);
    }
    const { box } = card;
    Object.assign(box.style, { left: `${node.x}px`, top: `${node.y}px`, width: `${node.width}px`, height: `${node.height}px`, zIndex: String(position + 1) });
    const colour = cssColour(node.color);
    if (colour) box.style.setProperty('--card', colour);
    else box.style.removeProperty('--card');
    box.toggleAttribute('data-chosen', chosen.has(node.id));
    box.setAttribute('aria-label', cardName(node));
    const key = contentKey(node);
    if (card.key === key) return;
    card.key = key;
    void cardContent(node, hooks)
      .catch(() => el('p', 'om-card-gone', 'This card cannot be drawn.'))
      .then((content) => {
        // A newer content is on its way.
        if (drawn.get(node.id)?.key === key) box.querySelector('.om-card-body')?.replaceChildren(content);
      });
  }
  function linePath(curve: Curve, colour: string | undefined, className: string): SVGPathElement {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', curve.path);
    path.setAttribute('class', className);
    if (colour) path.style.stroke = colour;
    return path;
  }
  function arrow({ at, side }: Curve['end'], colour: string | undefined): SVGPathElement {
    const turn = { top: 180, right: 270, bottom: 0, left: 90 }[side];
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', 'M0,0 L-6,11 L6,11 Z');
    path.setAttribute('class', 'om-canvas-arrow');
    path.setAttribute('transform', `translate(${at.join()}) rotate(${turn})`);
    if (colour) path.style.fill = colour;
    return path;
  }
  function renderLines(): void {
    const nodes = new Map(canvas.nodes.map((node) => [node.id, node]));
    lines.replaceChildren();
    for (const edge of canvas.edges) {
      const curve = edgeCurve(edge, nodes);
      if (!curve) continue;
      const colour = cssColour(edge.color);
      const line = document.createElementNS(SVG, 'g');
      line.dataset['id'] = edge.id;
      line.toggleAttribute('data-chosen', chosen.has(edge.id));
      // The wide one is easy to hit.
      line.append(linePath(curve, undefined, 'om-canvas-hit'), linePath(curve, colour, 'om-canvas-line'));
      if (edge.toEnd !== 'none') line.append(arrow(curve.end, colour));
      if (edge.fromEnd === 'arrow') line.append(arrow(curve.start, colour));
      if (edge.label) {
        const label = document.createElementNS(SVG, 'text');
        label.textContent = edge.label;
        label.setAttribute('x', String(curve.middle[0]));
        label.setAttribute('y', String(curve.middle[1]));
        line.append(label);
      }
      lines.append(line);
    }
    if (drag?.kind === 'line') {
      const start = { at: sidePoint(drag.from, drag.side), side: drag.side };
      const back = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;
      lines.append(linePath(curveBetween(start, { at: drag.at, side: back[drag.side] }), undefined, 'om-canvas-line'));
    }
  }
  function render(): void {
    const ids = new Set(canvas.nodes.map((node) => node.id));
    for (const [id, { box }] of drawn) {
      if (ids.has(id)) continue;
      box.remove();
      drawn.delete(id);
    }
    canvas.nodes.forEach(renderCard);
    renderLines();
    world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
    stage.toggleAttribute('data-connecting', connecting !== undefined);
    hint.hidden = canvas.nodes.length > 0;
    const hasCards = canvas.nodes.some((node) => chosen.has(node.id));
    chosenTools.hidden = chosen.size === 0;
    connectButton.hidden = !(hasCards && chosen.size === 1);
    groupButton.hidden = !hasCards;
    undoButton.disabled = past.length === 0;
    redoButton.disabled = future.length === 0;
  }
  function moveCamera(next: Camera): void {
    camera = next;
    world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  }
  function fit(): void {
    const corners = canvas.nodes.flatMap((n): Point[] => [[n.x, n.y], [n.x + n.width, n.y + n.height]]);
    const next = fitCamera(corners, stage.clientWidth, stage.clientHeight);
    // A small canvas is not blown up.
    moveCamera(next.scale > 1 ? zoomCamera(next, [stage.clientWidth / 2, stage.clientHeight / 2], 1 / next.scale) : next);
  }

  // ── Pointer ───────────────────────────────────────────────────────────
  const inStage = (e: MouseEvent): Point => {
    const box = stage.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const idAt = (target: EventTarget | null): string | undefined =>
    (target as Element | null)?.closest<HTMLElement | SVGElement>('[data-id]')?.dataset['id'];
  const down = new Map<number, Point>();
  let drag: Drag | undefined;
  let moved = 0;

  function startDrag(e: PointerEvent): Drag {
    const target = e.target as HTMLElement;
    const node = nodeOf(idAt(target));
    if (!node) return { kind: 'page' };
    const side = target.dataset['side'] as Side | undefined;
    if (side) return { kind: 'line', from: node, side, at: toPage(inStage(e)) };
    if (target.classList.contains('om-card-corner')) return { kind: 'size', before: canvas, id: node.id, dx: 0, dy: 0 };
    const ids = chosen.has(node.id) ? chosen : new Set([node.id]);
    return { kind: 'cards', before: canvas, ids: withGroupContent(canvas, ids), dx: 0, dy: 0 };
  }
  stage.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('.om-card-field') || e.button > 0) return;
    stage.setPointerCapture?.(e.pointerId);
    down.set(e.pointerId, inStage(e));
    if (down.size === 1) {
      moved = 0;
      drag = startDrag(e);
    } else {
      // The second finger: a zoom, and not the end of a move.
      if (drag && 'before' in drag) canvas = drag.before;
      drag = { kind: 'page' };
      render();
    }
  });
  function moveItems(active: Extract<Drag, { before: Canvas }>, dx: number, dy: number): void {
    active.dx += dx / camera.scale;
    active.dy += dy / camera.scale;
    const [x, y] = [Math.round(active.dx), Math.round(active.dy)];
    canvas =
      active.kind === 'cards'
        ? changeNodes(active.before, active.ids, (node) => ({ x: node.x + x, y: node.y + y }))
        : changeNodes(active.before, new Set([active.id]), (node) => ({
            width: Math.max(MIN_SIZE, node.width + x),
            height: Math.max(MIN_SIZE, node.height + y),
          }));
    render();
  }
  function pinch(id: number, before: Point, at: Point): void {
    const other = [...down].find(([key]) => key !== id)?.[1] as Point;
    const gap = (p: Point): number => Math.max(1, Math.hypot(p[0] - other[0], p[1] - other[1]));
    moveCamera(zoomCamera(camera, other, gap(at) / gap(before)));
  }
  stage.addEventListener('pointermove', (e) => {
    const before = down.get(e.pointerId);
    if (!before || !drag) return;
    const at = inStage(e);
    const [dx, dy] = [at[0] - before[0], at[1] - before[1]];
    moved += Math.hypot(dx, dy);
    down.set(e.pointerId, at);
    if (down.size === 2) pinch(e.pointerId, before, at);
    else if (drag.kind === 'page') moveCamera({ ...camera, x: camera.x + dx, y: camera.y + dy });
    else if (drag.kind === 'line') {
      drag.at = toPage(at);
      renderLines();
    } else if (moved > SLOP) moveItems(drag, dx, dy);
  });
  /** A link in a card. The page itself must never follow one. */
  function followLink(target: EventTarget | null): boolean {
    const anchor = (target as Element | null)?.closest<HTMLAnchorElement>('.om-card a');
    const { note, heading } = anchor?.dataset ?? {};
    const url = anchor?.getAttribute('href') ?? '';
    if (note !== undefined) {
      dialog.close();
      hooks.follow(note, heading);
    } else if (webLink(url)) hooks.openLink(url);
    else return false;
    return true;
  }
  stage.addEventListener('click', (e) => (e.target as Element).closest('a') && e.preventDefault());
  stage.addEventListener('dragstart', (e) => e.preventDefault());
  function click(e: PointerEvent, id: string | undefined, target: EventTarget | null): void {
    if (connecting === undefined && followLink(target)) return;
    const node = nodeOf(id);
    if (node && finishConnect(node)) return;
    connecting = undefined;
    if (id === undefined) choose([]);
    else if (e.shiftKey) choose(chosen.has(id) ? [...chosen].filter((other) => other !== id) : [...chosen, id]);
    else choose([id]);
    (id === undefined ? stage : drawn.get(id)?.box)?.focus({ preventScroll: true });
  }
  function endDrag(e: PointerEvent, ended: Drag): void {
    // The pointer is captured, so the event does not name the card below it.
    const target = document.elementFromPoint?.(e.clientX, e.clientY) ?? e.target;
    if (ended.kind === 'line') {
      const to = nodeOf(idAt(target));
      if (to) link(ended.from, to, ended.side);
      else if (moved > SLOP) {
        const next = add({ type: 'text', text: '' }, ended.at);
        link(ended.from, next, ended.side);
        edit(next);
      } else render();
    } else if (moved <= SLOP) click(e, idAt(target), target);
    else if ('before' in ended) {
      const after = canvas;
      canvas = ended.before;
      commit(after);
    }
  }
  stage.addEventListener('pointerup', (e) => {
    if (!down.delete(e.pointerId) || down.size > 0 || !drag) return;
    const ended = drag;
    drag = undefined;
    endDrag(e, ended);
  });
  stage.addEventListener('pointercancel', (e) => {
    if (!down.delete(e.pointerId) || !drag) return;
    if ('before' in drag) canvas = drag.before;
    drag = undefined;
    render();
  });
  stage.addEventListener('dblclick', (e) => {
    if ((e.target as Element).closest('.om-card-field')) return;
    const id = idAt(document.elementFromPoint?.(e.clientX, e.clientY) ?? e.target);
    const node = nodeOf(id);
    if (node) open(node);
    else if (id === undefined) addText(toPage(inStage(e)));
    else {
      choose([id]);
      void rename();
    }
  });
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) moveCamera(zoomCamera(camera, inStage(e), Math.exp(-e.deltaY * 0.01)));
      else moveCamera({ ...camera, x: camera.x - e.deltaX, y: camera.y - e.deltaY });
    },
    { passive: false },
  );

  // ── Keyboard ──────────────────────────────────────────────────────────
  const ARROWS: Readonly<Record<string, Point>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  function onArrow([dx, dy]: Point, isSize: boolean): void {
    if (chosen.size === 0) moveCamera({ ...camera, x: camera.x - dx * 60, y: camera.y - dy * 60 });
    else if (isSize) {
      const size = (n: CanvasNode) => ({ width: Math.max(MIN_SIZE, n.width + dx * 20), height: Math.max(MIN_SIZE, n.height + dy * 20) });
      commit(changeNodes(canvas, chosen, size));
    } else commit(changeNodes(canvas, withGroupContent(canvas, chosen), (n) => ({ x: n.x + dx * 20, y: n.y + dy * 20 })));
  }
  function onCommandKey(key: string, isShift: boolean): boolean {
    if (key === 'z') (isShift ? redo : undo)();
    else if (key === 'a') choose(canvas.nodes.map((node) => node.id));
    else return false;
    return true;
  }
  function onKey(e: KeyboardEvent): boolean {
    if (e.metaKey || e.ctrlKey) return onCommandKey(e.key.toLowerCase(), e.shiftKey);
    const node = nodeOf(idAt(e.target));
    const arrow = ARROWS[e.key];
    if (arrow) onArrow(arrow, e.shiftKey);
    else if (e.key === 'Enter' && node) {
      if (!finishConnect(node)) open(node);
    } else if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else if (e.key === 'Escape' && (connecting !== undefined || chosen.size > 0)) {
      connecting = undefined;
      choose([]);
    } else return false;
    return true;
  }
  stage.addEventListener('keydown', (e) => {
    if (!onKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
  });
  // Tab goes from card to card, and the card that has the focus is chosen.
  world.addEventListener('focusin', (e) => {
    const id = idAt(e.target);
    if (down.size === 0 && connecting === undefined && id !== undefined && !chosen.has(id)) choose([id]);
  });

  // ── Tools ─────────────────────────────────────────────────────────────
  const connectButton = iconButton('graph', 'Connect to another card', startConnect);
  const groupButton = iconButton('notes', 'Put in a group', group);
  const undoButton = iconButton('undo', 'Undo', undo);
  const redoButton = iconButton('redo', 'Redo', redo);
  const swatches = COLOURS.map((color, i) => {
    const swatch = el('button', 'om-swatch');
    swatch.type = 'button';
    swatch.title = COLOUR_NAMES[i] as string;
    swatch.setAttribute('aria-label', COLOUR_NAMES[i] as string);
    swatch.style.setProperty('--card', cssColour(color) as string);
    swatch.addEventListener('click', () => paint(color));
    return swatch;
  });
  const chosenTools = el(
    'div',
    'om-canvas-tools',
    ...swatches,
    iconButton('compose', 'Name', () => void rename()),
    connectButton,
    groupButton,
    iconButton('trash', 'Delete', remove),
  );
  chosenTools.setAttribute('role', 'toolbar');
  chosenTools.setAttribute('aria-label', 'Chosen cards');
  const title = el('h2', '', name);
  title.dir = 'auto';
  const { dialog, closed } = showDialog(
    el(
      'section',
      'om-graph',
      el(
        'header',
        'om-graph-head',
        title,
        el('span', 'om-spacer'),
        iconButton('plus', 'New card', () => addText()),
        iconButton('note', 'Add a note or an image', () => hooks.pickFile((path) => void add({ type: 'file', file: path, height: 320 }))),
        undoButton,
        redoButton,
        iconButton('fit', 'Show all', fit),
        iconButton('close', 'Close', () => dialog.close()),
      ),
      stage,
      hint,
      chosenTools,
      said,
    ),
    'om-dialog--full',
  );
  void closed.then(() => hooks.onClose());
  render();
  fit();
  stage.focus({ preventScroll: true });
  return {
    replace(next) {
      canvas = next;
      past.length = 0;
      future = [];
      choose([]);
    },
    close: () => dialog.close(),
  };
}
