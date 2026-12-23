/**
 * The JSON Canvas format 1.0 (jsoncanvas.org), which Obsidian uses too.
 *
 * Every change makes a new value, so Undo keeps the old one. Fields and cards
 * that this app does not know stay in the file as they are.
 */

export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type Side = (typeof SIDES)[number];
export type Point = readonly [number, number];

export interface CanvasNode {
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color?: string;
  readonly text?: string;
  readonly file?: string;
  readonly url?: string;
  readonly label?: string;
}

export interface CanvasEdge {
  readonly id: string;
  readonly fromNode: string;
  readonly fromSide?: Side;
  readonly fromEnd?: 'none' | 'arrow';
  readonly toNode: string;
  readonly toSide?: Side;
  readonly toEnd?: 'none' | 'arrow';
  readonly color?: string;
  readonly label?: string;
}

export interface Canvas {
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  /** Everything else of the file: other keys, and entries that are not valid. */
  readonly rest: {
    readonly keys: Readonly<Record<string, unknown>>;
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isOptionalText = (value: unknown): boolean => value === undefined || isText(value);

/** What a card of each type cannot be without. */
const CONTENT: Readonly<Record<string, string | undefined>> = { text: 'text', file: 'file', link: 'url' };

function isNode(value: unknown): value is CanvasNode {
  if (!isRecord(value) || !isText(value['id']) || !isText(value['type'])) return false;
  const hasPlace = ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(value[key]));
  const content = CONTENT[value['type']];
  const isKnown = value['type'] === 'group' || (content !== undefined && isText(value[content]));
  return hasPlace && isKnown && isOptionalText(value['color']) && isOptionalText(value['label']);
}

function isEdge(value: unknown): value is CanvasEdge {
  return (
    isRecord(value) &&
    ['id', 'fromNode', 'toNode'].every((key) => isText(value[key])) &&
    ['fromSide', 'toSide'].every((key) => value[key] === undefined || SIDES.includes(value[key] as Side)) &&
    isOptionalText(value['color']) &&
    isOptionalText(value['label'])
  );
}

function split<T>(values: unknown, isValid: (value: unknown) => value is T): { valid: T[]; other: unknown[] } {
  const all: unknown[] = Array.isArray(values) ? values : [];
  return { valid: all.filter(isValid), other: all.filter((value) => !isValid(value)) };
}

export const EMPTY_CANVAS: Canvas = { nodes: [], edges: [], rest: { keys: {}, nodes: [], edges: [] } };

/** Throws when the text is no canvas. An empty file is an empty canvas, as in Obsidian. */
export function parseCanvas(text: string): Canvas {
  if (text.trim() === '') return EMPTY_CANVAS;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON');
  }
  const isCanvas = isRecord(data) && [data['nodes'], data['edges']].every((list) => list === undefined || Array.isArray(list));
  if (!isCanvas) throw new Error('The file is not a canvas');
  const { nodes, edges, ...keys } = data as Record<string, unknown>;
  const [cards, lines] = [split(nodes, isNode), split(edges, isEdge)];
  return { nodes: cards.valid, edges: lines.valid, rest: { keys, nodes: cards.other, edges: lines.other } };
}

export const serialiseCanvas = ({ nodes, edges, rest }: Canvas): string =>
  JSON.stringify({ ...rest.keys, nodes: [...rest.nodes, ...nodes], edges: [...rest.edges, ...edges] }, null, '\t');

// ── Changes ─────────────────────────────────────────────────────────────

/** 16 hexadecimal signs, as Obsidian writes them. */
export const newId = (): string =>
  [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export const addNodes = (canvas: Canvas, ...nodes: CanvasNode[]): Canvas => ({ ...canvas, nodes: [...canvas.nodes, ...nodes] });

export const changeNodes = (
  canvas: Canvas,
  ids: ReadonlySet<string>,
  change: (node: CanvasNode) => Partial<CanvasNode>,
): Canvas => ({ ...canvas, nodes: canvas.nodes.map((node) => (ids.has(node.id) ? { ...node, ...change(node) } : node)) });

export const changeEdges = (
  canvas: Canvas,
  ids: ReadonlySet<string>,
  change: (edge: CanvasEdge) => Partial<CanvasEdge>,
): Canvas => ({ ...canvas, edges: canvas.edges.map((edge) => (ids.has(edge.id) ? { ...edge, ...change(edge) } : edge)) });

/** Removes cards and lines, and the lines of the removed cards. */
export const removeItems = (canvas: Canvas, ids: ReadonlySet<string>): Canvas => ({
  ...canvas,
  nodes: canvas.nodes.filter((node) => !ids.has(node.id)),
  edges: canvas.edges.filter((edge) => ![edge.id, edge.fromNode, edge.toNode].some((id) => ids.has(id))),
});

/** Connects two cards. A line to the same card, or a second equal line, says nothing. */
export function connect(canvas: Canvas, edge: Omit<CanvasEdge, 'id'>): Canvas {
  const exists = canvas.edges.some((other) => other.fromNode === edge.fromNode && other.toNode === edge.toNode);
  if (edge.fromNode === edge.toNode || exists) return canvas;
  return { ...canvas, edges: [...canvas.edges, { id: newId(), ...edge }] };
}

const contains = (group: CanvasNode, node: CanvasNode): boolean =>
  node.id !== group.id &&
  node.x >= group.x &&
  node.y >= group.y &&
  node.x + node.width <= group.x + group.width &&
  node.y + node.height <= group.y + group.height;

/** The cards, and what lies in the groups among them: it moves with the group. */
export function withGroupContent(canvas: Canvas, ids: ReadonlySet<string>): Set<string> {
  const groups = canvas.nodes.filter((node) => node.type === 'group' && ids.has(node.id));
  const inside = canvas.nodes.filter((node) => groups.some((group) => contains(group, node)));
  return new Set([...ids, ...inside.map((node) => node.id)]);
}

/** Points file cards to a note or a folder that moved. Null when none did. */
export function moveFiles(canvas: Canvas, from: string, to: string): Canvas | null {
  const moved = canvas.nodes.filter(({ type, file }) => type === 'file' && (file === from || file?.startsWith(`${from}/`)));
  if (moved.length === 0) return null;
  return changeNodes(canvas, new Set(moved.map((node) => node.id)), (node) => ({ file: to + (node.file ?? '').slice(from.length) }));
}

// ── Lines ───────────────────────────────────────────────────────────────

const OUTWARD: Readonly<Record<Side, Point>> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

/** The middle of a side. */
export function sidePoint(node: CanvasNode, side: Side): Point {
  const [dx, dy] = OUTWARD[side];
  return [node.x + (node.width * (1 + dx)) / 2, node.y + (node.height * (1 + dy)) / 2];
}

/** The side that looks at a point. */
export function sideTowards(node: CanvasNode, [x, y]: Point): Side {
  const dx = (x - node.x - node.width / 2) / node.width;
  const dy = (y - node.y - node.height / 2) / node.height;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'bottom' : 'top';
}

const centre = (node: CanvasNode): Point => [node.x + node.width / 2, node.y + node.height / 2];

export interface Curve {
  /** For the `d` of an SVG path. */
  path: string;
  middle: Point;
  start: { at: Point; side: Side };
  end: { at: Point; side: Side };
}

export function curveBetween(from: { at: Point; side: Side }, to: { at: Point; side: Side }): Curve {
  const reach = Math.max(40, Math.hypot(to.at[0] - from.at[0], to.at[1] - from.at[1]) / 2);
  const control = ({ at, side }: { at: Point; side: Side }): Point => [
    at[0] + OUTWARD[side][0] * reach,
    at[1] + OUTWARD[side][1] * reach,
  ];
  const [a, b] = [control(from), control(to)];
  const middle = (i: 0 | 1): number => (from.at[i] + 3 * a[i] + 3 * b[i] + to.at[i]) / 8;
  return { path: `M${from.at.join()}C${a.join()} ${b.join()} ${to.at.join()}`, middle: [middle(0), middle(1)], start: from, end: to };
}

export function edgeCurve(edge: CanvasEdge, nodes: ReadonlyMap<string, CanvasNode>): Curve | undefined {
  const [from, to] = [nodes.get(edge.fromNode), nodes.get(edge.toNode)];
  if (!from || !to) return undefined;
  const fromSide = edge.fromSide ?? sideTowards(from, centre(to));
  const toSide = edge.toSide ?? sideTowards(to, centre(from));
  return curveBetween({ at: sidePoint(from, fromSide), side: fromSide }, { at: sidePoint(to, toSide), side: toSide });
}
