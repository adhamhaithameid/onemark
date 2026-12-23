/**
 * The graph of the library: every note is a dot, every link is a line.
 *
 * Rust places the dots (`layout.rs`); this module draws them on a canvas and
 * handles the pointer. Mouse: drag, scroll or pinch to move and zoom. Touch:
 * one finger moves, two fingers zoom. Keyboard: the arrows go to the nearest
 * note in that direction, Enter opens it, + and - zoom, 0 shows all.
 */
import type { NoteGraph } from '../note-index.js';
import { el, iconButton, segmented } from './dom.js';
import { showDialog } from './overlays.js';

export interface GraphHooks {
  current: string | undefined;
  onOpen(path: string): void;
  /** A dot of a note that is only named by a link. */
  onCreate(name: string): void;
}

type Point = readonly [number, number];
/** Screen = place × scale + offset. */
export interface Camera {
  x: number;
  y: number;
  scale: number;
}

const MIN_SCALE = 0.05;
const MAX_SCALE = 6;
/** Space around a dot that still counts as the dot, in screen pixels. */
const REACH = { mouse: 8, touch: 22 };
/** Movement below this is a click, not a drag. */
const SLOP = 5;

/** The camera that shows all places in a box of this size. */
export function fitCamera(places: readonly Point[], width: number, height: number): Camera {
  if (places.length === 0) return { x: width / 2, y: height / 2, scale: 1 };
  const xs = places.map((p) => p[0]);
  const ys = places.map((p) => p[1]);
  // Not `Math.min(...xs)`: a big library has more notes than arguments fit.
  const low = (values: number[]): number => values.reduce((a, b) => Math.min(a, b));
  const high = (values: number[]): number => values.reduce((a, b) => Math.max(a, b));
  const [left, right, top, bottom] = [low(xs), high(xs), low(ys), high(ys)];
  const margin = 48;
  const scale = Math.min(
    2,
    Math.max(
      MIN_SCALE,
      Math.min(
        Math.max(1, width - 2 * margin) / Math.max(1, right - left),
        Math.max(1, height - 2 * margin) / Math.max(1, bottom - top),
      ),
    ),
  );
  return { x: width / 2 - ((left + right) / 2) * scale, y: height / 2 - ((top + bottom) / 2) * scale, scale };
}

/** Zooms; the place under `at` stays under it. */
export function zoomCamera(camera: Camera, at: Point, factor: number): Camera {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, camera.scale * factor));
  const real = scale / camera.scale;
  return { scale, x: at[0] - (at[0] - camera.x) * real, y: at[1] - (at[1] - camera.y) * real };
}

/** The nearest place in the direction of an arrow key, or undefined. */
export function placeInDirection(places: readonly Point[], from: number, dx: number, dy: number): number | undefined {
  const start = places[from];
  if (!start) return undefined;
  let best: number | undefined;
  let bestCost = Infinity;
  places.forEach((place, i) => {
    const x = place[0] - start[0];
    const y = place[1] - start[1];
    const ahead = x * dx + y * dy;
    const aside = Math.abs(x * dy) + Math.abs(y * dx);
    if (i === from || ahead <= 0 || aside > ahead * 2) return;
    if (ahead + 2 * aside < bestCost) [best, bestCost] = [i, ahead + 2 * aside];
  });
  return best;
}

/** Only the note at `centre` and the notes that link with it. */
export function nearGraph(graph: NoteGraph, centre: number): NoteGraph {
  const keep = new Set([centre]);
  for (const [a, b] of graph.links) {
    if (a === centre) keep.add(b);
    if (b === centre) keep.add(a);
  }
  const order = [...keep];
  const position = new Map(order.map((node, i) => [node, i]));
  // On a circle: the places of the big picture can be far apart.
  const radius = Math.max(70, (order.length * 26) / (2 * Math.PI));
  return {
    nodes: order.map((i) => graph.nodes[i] as NoteGraph['nodes'][number]),
    links: graph.links.flatMap(([a, b]) => {
      const [from, to] = [position.get(a), position.get(b)];
      return from === undefined || to === undefined ? [] : [[from, to] as [number, number]];
    }),
    places: order.map((_, i) => {
      if (i === 0) return [0, 0];
      const angle = ((i - 1) / (order.length - 1)) * 2 * Math.PI - Math.PI / 2;
      return [radius * Math.cos(angle), radius * Math.sin(angle)];
    }),
  };
}

export function openGraph(whole: NoteGraph, hooks: GraphHooks): void {
  let graph = whole;
  let degrees: number[] = [];
  let neighbours: Array<Set<number>> = [];
  let camera: Camera = { x: 0, y: 0, scale: 1 };
  let active: number | undefined;
  let words: string[] = [];
  const here = whole.nodes.findIndex((node) => node.path !== null && node.path === hooks.current);

  const canvas = el('canvas', 'om-graph-canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  const said = el('p', 'om-visually-hidden');
  said.setAttribute('role', 'status');
  const search = el('input', 'om-input om-graph-search');
  search.type = 'search';
  search.placeholder = 'Find in graph';
  search.setAttribute('aria-label', 'Find in graph');
  search.addEventListener('input', () => {
    words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    draw();
  });
  const extent = segmented<'all' | 'near'>(
    'Notes in the graph',
    [
      { value: 'all', label: 'All' },
      { value: 'near', label: 'This note' },
    ],
    (value) => show(value),
  );
  const empty = el('p', 'om-graph-empty', 'No notes yet. Link notes with [[Name]] and they show here.');
  empty.hidden = whole.nodes.length > 0;
  const { dialog, closed } = showDialog(
    el(
      'section',
      'om-graph',
      el(
        'header',
        'om-graph-head',
        el('h2', '', 'Graph'),
        ...(here >= 0 ? [extent.el] : []),
        el('span', 'om-spacer'),
        search,
        iconButton('fit', 'Show all', () => fit()),
        iconButton('close', 'Close', () => dialog.close()),
      ),
      canvas,
      empty,
      said,
    ),
    'om-dialog--full',
  );

  const context = canvas.getContext('2d');
  const size = (): [number, number] => [canvas.clientWidth, canvas.clientHeight];
  const screen = (i: number): Point => {
    const place = graph.places[i] as Point;
    return [place[0] * camera.scale + camera.x, place[1] * camera.scale + camera.y];
  };
  const radius = (i: number): number =>
    Math.min(18, (3 + 1.4 * Math.sqrt(degrees[i] ?? 0)) * Math.min(1.6, Math.max(0.5, Math.sqrt(camera.scale))));

  function show(value: 'all' | 'near'): void {
    extent.set(value);
    graph = value === 'near' ? nearGraph(whole, here) : whole;
    degrees = graph.nodes.map(() => 0);
    neighbours = graph.nodes.map(() => new Set());
    for (const [a, b] of graph.links) {
      degrees[a]!++;
      degrees[b]!++;
      neighbours[a]!.add(b);
      neighbours[b]!.add(a);
    }
    active = undefined;
    const notes = graph.nodes.filter((node) => node.path !== null).length;
    const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
    canvas.setAttribute(
      'aria-label',
      `Graph of ${count(notes, 'note')} and ${count(graph.links.length, 'link')}. Use the arrow keys to go from note to note.`,
    );
    fit();
  }
  function fit(): void {
    camera = fitCamera(graph.places, ...size());
    draw();
  }

  let frame = 0;
  function draw(): void {
    // Many events in one frame draw once.
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      paint();
    });
  }
  function paint(): void {
    if (!context) return;
    const [width, height] = size();
    const ratio = devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const style = getComputedStyle(canvas);
    const colour = (name: string): string => style.getPropertyValue(name);
    const [text, muted, line, accent, back] = ['--om-text', '--om-text-muted', '--om-border-strong', '--om-primary', '--om-bg'].map(
      colour,
    ) as [string, string, string, string, string];
    const found = (i: number): boolean => {
      const title = graph.nodes[i]!.title.toLowerCase();
      return words.every((word) => title.includes(word) || graph.nodes[i]!.tags.some((tag) => `#${tag}`.startsWith(word)));
    };
    // The note under the pointer and its neighbours stay bright.
    const bright = graph.nodes.map(
      (_, i) => found(i) && (active === undefined || i === active || neighbours[active]!.has(i)),
    );
    const isHere = (i: number): boolean => graph.nodes[i]!.path !== null && graph.nodes[i]!.path === hooks.current;

    const lines = (wanted: boolean, stroke: string, alpha: number): void => {
      context.beginPath();
      for (const [a, b] of graph.links) {
        const touches = active !== undefined && (a === active || b === active);
        if (touches !== wanted) continue;
        const [ax, ay] = screen(a);
        const [bx, by] = screen(b);
        context.moveTo(ax, ay);
        context.lineTo(bx, by);
      }
      context.strokeStyle = stroke;
      context.globalAlpha = alpha;
      context.stroke();
    };
    context.lineWidth = 1;
    lines(false, line, active === undefined && words.length === 0 ? 0.7 : 0.25);
    lines(true, accent, 0.9);

    graph.nodes.forEach((node, i) => {
      const [x, y] = screen(i);
      if (x < -20 || y < -20 || x > width + 20 || y > height + 20) return;
      context.globalAlpha = bright[i] ? 1 : 0.18;
      context.beginPath();
      context.arc(x, y, radius(i), 0, 2 * Math.PI);
      context.fillStyle = node.path === null ? back : i === active || isHere(i) ? accent : muted;
      context.fill();
      if (node.path === null) {
        context.strokeStyle = muted;
        context.stroke();
      }
    });

    // Names where there is room: first the notes with the most links.
    context.font = `12px ${style.fontFamily}`;
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.fillStyle = text;
    const taken: Array<[number, number, number, number]> = [];
    // A name must not cover a dot. In a crowd that would hide every name.
    if (graph.nodes.length <= 1500) {
      graph.nodes.forEach((_, i) => {
        const [x, y] = screen(i);
        const r = radius(i);
        if (bright[i]) taken.push([x - r, y - r, x + r, y + r]);
      });
    }
    const order = graph.nodes
      .map((_, i) => i)
      .filter((i) => bright[i])
      .sort((a, b) => Number(b === active) - Number(a === active) || Number(isHere(b)) - Number(isHere(a)) || degrees[b]! - degrees[a]!);
    for (const i of order.slice(0, 400)) {
      const [x, y] = screen(i);
      if (x < 0 || y < 0 || x > width || y > height) continue;
      const title = graph.nodes[i]!.title;
      const name = title.length > 32 ? `${title.slice(0, 31)}…` : title;
      const half = context.measureText(name).width / 2 + 4;
      const top = y + radius(i) + 3;
      const box: [number, number, number, number] = [x - half, top, x + half, top + 15];
      // The note under the pointer and the open note always have a name.
      if (i !== active && !isHere(i) && taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
      taken.push(box);
      context.globalAlpha = 1;
      context.fillText(name, x, top);
    }
    context.globalAlpha = 1;
  }

  // ── Pointer ───────────────────────────────────────────────────────────
  const inCanvas = (e: MouseEvent): Point => {
    const box = canvas.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  function nodeAt(at: Point, reach: number): number | undefined {
    let best: number | undefined;
    let nearest = Infinity;
    graph.nodes.forEach((_, i) => {
      const [x, y] = screen(i);
      const distance = Math.hypot(x - at[0], y - at[1]) - radius(i);
      if (distance <= reach && distance < nearest) [best, nearest] = [i, distance];
    });
    return best;
  }
  function choose(i: number | undefined): void {
    const node = i === undefined ? undefined : graph.nodes[i];
    if (!node) return;
    dialog.close();
    if (node.path === null) hooks.onCreate(node.title);
    else hooks.onOpen(node.path);
  }

  const down = new Map<number, Point>();
  let moved = 0;
  /** The dot that this drag moves; without one it moves the picture. */
  let held: number | undefined;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture?.(e.pointerId);
    down.set(e.pointerId, inCanvas(e));
    if (down.size === 1) {
      moved = 0;
      held = e.pointerType === 'mouse' ? nodeAt(inCanvas(e), REACH.mouse) : undefined;
    } else held = undefined;
  });
  canvas.addEventListener('pointermove', (e) => {
    const at = inCanvas(e);
    const before = down.get(e.pointerId);
    if (!before) {
      const next = nodeAt(at, REACH.mouse);
      canvas.style.cursor = next === undefined ? 'grab' : 'pointer';
      if (next !== active) {
        active = next;
        draw();
      }
      return;
    }
    const [dx, dy] = [at[0] - before[0], at[1] - before[1]];
    moved += Math.hypot(dx, dy);
    if (down.size === 2) {
      const other = [...down.entries()].find(([id]) => id !== e.pointerId)![1];
      const gap = (p: Point): number => Math.max(1, Math.hypot(p[0] - other[0], p[1] - other[1]));
      camera = zoomCamera(camera, other, gap(at) / gap(before));
    } else if (held !== undefined && moved > SLOP) {
      const place = graph.places[held] as [number, number];
      graph.places[held] = [place[0] + dx / camera.scale, place[1] + dy / camera.scale];
    } else if (held === undefined) camera = { ...camera, x: camera.x + dx, y: camera.y + dy };
    down.set(e.pointerId, at);
    draw();
  });
  const release = (e: PointerEvent): void => {
    const wasLast = down.delete(e.pointerId) && down.size === 0;
    if (wasLast && e.type === 'pointerup' && moved <= SLOP) {
      choose(nodeAt(inCanvas(e), e.pointerType === 'mouse' ? REACH.mouse : REACH.touch));
    }
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => {
    if (down.size > 0 || active === undefined) return;
    active = undefined;
    draw();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      // A pinch on a trackpad comes as a wheel with Ctrl.
      camera = zoomCamera(camera, inCanvas(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
      draw();
    },
    { passive: false },
  );

  // ── Keyboard ──────────────────────────────────────────────────────────
  const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  canvas.addEventListener('keydown', (e) => {
    const [width, height] = size();
    const arrow = ARROWS[e.key];
    if (arrow) {
      const first = Math.max(0, graph.nodes.findIndex((node) => node.path !== null && node.path === hooks.current));
      const next = active === undefined ? first : placeInDirection(graph.places, active, ...arrow);
      if (next !== undefined && graph.nodes[next]) {
        active = next;
        const [x, y] = screen(next);
        if (x < 40 || y < 40 || x > width - 40 || y > height - 40) {
          camera = { ...camera, x: camera.x + width / 2 - x, y: camera.y + height / 2 - y };
        }
        const count = degrees[next] ?? 0;
        said.textContent = `${graph.nodes[next].title}, ${count === 1 ? '1 link' : `${count} links`}`;
      }
    } else if (e.key === 'Enter') choose(active);
    else if (e.key === '+' || e.key === '=') camera = zoomCamera(camera, [width / 2, height / 2], 1.25);
    else if (e.key === '-') camera = zoomCamera(camera, [width / 2, height / 2], 0.8);
    else if (e.key === '0') fit();
    else return;
    e.preventDefault();
    draw();
  });

  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : undefined;
  resize?.observe(canvas);
  void closed.then(() => {
    resize?.disconnect();
    cancelAnimationFrame(frame);
  });
  show('all');
  canvas.focus({ preventScroll: true });
}
