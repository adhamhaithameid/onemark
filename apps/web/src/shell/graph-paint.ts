/** Draws the graph on a canvas. `graph-view.ts` owns the state and the input. */
import type { NoteGraph } from '../note-index.js';

export type Point = readonly [number, number];

/** Screen = place × scale + offset. */
export interface Camera {
  x: number;
  y: number;
  scale: number;
}

export interface Scene {
  graph: NoteGraph;
  /** Links per node. */
  degrees: number[];
  neighbours: Array<Set<number>>;
  camera: Camera;
  /** The node under the pointer or chosen with the keyboard. */
  active: number | undefined;
  /** Lowercase words of the search field. */
  words: string[];
  width: number;
  height: number;
  /** The path of the open note. */
  current: string | undefined;
}

export interface GraphColours {
  text: string;
  dot: string;
  line: string;
  accent: string;
  back: string;
  font: string;
}

/** More names than this do not fit on a screen. */
const MAX_NAMES = 400;
/** In a bigger crowd the dots would leave no room for any name. */
const MAX_DOTS_AS_OBSTACLES = 1500;

export const toScreen = (place: Point, camera: Camera): Point => [
  place[0] * camera.scale + camera.x,
  place[1] * camera.scale + camera.y,
];

export const dotRadius = (links: number, scale: number): number =>
  Math.min(18, (3 + 1.4 * Math.sqrt(links)) * Math.min(1.6, Math.max(0.5, Math.sqrt(scale))));

export function graphColours(element: Element): GraphColours {
  const style = getComputedStyle(element);
  const token = (name: string): string => style.getPropertyValue(name);
  return {
    text: token('--om-text'),
    dot: token('--om-text-muted'),
    line: token('--om-border-strong'),
    accent: token('--om-primary'),
    back: token('--om-bg'),
    font: style.fontFamily,
  };
}

type Box = readonly [left: number, top: number, right: number, bottom: number];
const overlap = (a: Box, b: Box): boolean => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

const isCurrent = ({ graph, current }: Scene, i: number): boolean =>
  current !== undefined && graph.nodes[i]?.path === current;

/** The nodes that the search finds, and near the active node only its neighbours. */
export function brightNodes({ graph, words, active, neighbours }: Scene): boolean[] {
  const isFound = (title: string, tags: string[]): boolean =>
    words.every((word) => title.includes(word) || tags.some((tag) => `#${tag}`.startsWith(word)));
  const isNear = (i: number): boolean => active === undefined || i === active || neighbours[active]!.has(i);
  return graph.nodes.map((node, i) => isNear(i) && isFound(node.title.toLowerCase(), node.tags));
}

function paintLines(context: CanvasRenderingContext2D, scene: Scene, colours: GraphColours): void {
  const { graph, camera, active, words } = scene;
  const stroke = (links: NoteGraph['links'], colour: string, alpha: number): void => {
    context.beginPath();
    for (const [a, b] of links) {
      context.moveTo(...toScreen(graph.places[a] as Point, camera));
      context.lineTo(...toScreen(graph.places[b] as Point, camera));
    }
    context.strokeStyle = colour;
    context.globalAlpha = alpha;
    context.stroke();
  };
  const isQuiet = active === undefined && words.length === 0;
  context.lineWidth = 1;
  stroke(graph.links, colours.line, isQuiet ? 0.7 : 0.25);
  stroke(graph.links.filter((link) => active !== undefined && link.includes(active)), colours.accent, 0.9);
}

function paintDots(context: CanvasRenderingContext2D, scene: Scene, colours: GraphColours, bright: boolean[]): void {
  const { graph, camera, degrees, active } = scene;
  graph.nodes.forEach((node, i) => {
    const [x, y] = toScreen(graph.places[i] as Point, camera);
    if (!isVisible([x, y], scene, 20)) return;
    context.globalAlpha = bright[i] ? 1 : 0.18;
    context.beginPath();
    context.arc(x, y, dotRadius(degrees[i] ?? 0, camera.scale), 0, 2 * Math.PI);
    if (node.path === null) {
      // A note that does not exist yet is a ring.
      context.fillStyle = colours.back;
      context.strokeStyle = colours.dot;
      context.stroke();
    } else context.fillStyle = i === active || isCurrent(scene, i) ? colours.accent : colours.dot;
    context.fill();
  });
}

const isVisible = ([x, y]: Point, { width, height }: Scene, margin: number): boolean =>
  x >= -margin && y >= -margin && x <= width + margin && y <= height + margin;

/** Names where there is room; the notes with the most links go first. */
function paintNames(context: CanvasRenderingContext2D, scene: Scene, colours: GraphColours, bright: boolean[]): void {
  const { graph, camera, degrees, active } = scene;
  const place = (i: number): Point => toScreen(graph.places[i] as Point, camera);
  const radius = (i: number): number => dotRadius(degrees[i] ?? 0, camera.scale);
  const shown = graph.nodes.map((_, i) => i).filter((i) => bright[i]);
  const taken: Box[] = [];
  if (graph.nodes.length <= MAX_DOTS_AS_OBSTACLES) {
    for (const i of shown) {
      const [[x, y], r] = [place(i), radius(i)];
      taken.push([x - r, y - r, x + r, y + r]);
    }
  }
  // The active and the open note always have a name.
  const isKept = (i: number): boolean => i === active || isCurrent(scene, i);
  const rank = (i: number): number => (isKept(i) ? Infinity : (degrees[i] ?? 0));
  const order = shown.sort((a, b) => (rank(a) === rank(b) ? a - b : rank(b) - rank(a)));

  context.font = `12px ${colours.font}`;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.fillStyle = colours.text;
  context.globalAlpha = 1;
  for (const i of order.slice(0, MAX_NAMES)) {
    const [x, y] = place(i);
    if (!isVisible([x, y], scene, 0)) continue;
    const title = graph.nodes[i]!.title;
    const name = title.length > 32 ? `${title.slice(0, 31)}…` : title;
    const half = context.measureText(name).width / 2 + 4;
    const top = y + radius(i) + 3;
    const box: Box = [x - half, top, x + half, top + 15];
    if (!isKept(i) && taken.some((other) => overlap(box, other))) continue;
    taken.push(box);
    context.fillText(name, x, top);
  }
}

export function paintGraph(context: CanvasRenderingContext2D, scene: Scene, colours: GraphColours): void {
  const bright = brightNodes(scene);
  context.globalAlpha = 1;
  context.clearRect(0, 0, scene.width, scene.height);
  paintLines(context, scene, colours);
  paintDots(context, scene, colours, bright);
  paintNames(context, scene, colours, bright);
}
