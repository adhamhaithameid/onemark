import { describe, expect, it } from 'vitest';

import { brightNodes, paintGraph, type GraphColours, type Scene } from '../../src/shell/graph-paint.js';

const colours: GraphColours = { text: 'text', dot: 'dot', line: 'line', accent: 'accent', back: 'back', font: 'f' };

const scene = (change: Partial<Scene> = {}): Scene => ({
  graph: {
    nodes: [
      { path: 'Home.md', title: 'Home', tags: [] },
      { path: 'Plan.md', title: 'Plan', tags: ['work/q3'] },
      { path: null, title: 'Nowhere', tags: [] },
      { path: 'Far.md', title: 'Far', tags: [] },
    ],
    links: [[0, 1], [1, 2]],
    places: [[100, 100], [200, 100], [300, 100], [9000, 100]],
  },
  degrees: [1, 2, 1, 0],
  neighbours: [new Set([1]), new Set([0, 2]), new Set([1]), new Set()],
  camera: { x: 0, y: 0, scale: 1 },
  active: undefined,
  words: [],
  width: 800,
  height: 600,
  current: 'Home.md',
  ...change,
});

/** Records what is drawn, with the colour and the strength at that moment. */
function draw(what: Scene) {
  const state = { globalAlpha: 1, fillStyle: '', strokeStyle: '', at: [0, 0] as number[], lines: 0 };
  const dots: Array<{ x: number; colour: string; alpha: number }> = [];
  const strokes: Array<{ colour: string; alpha: number; lines: number }> = [];
  const names: string[] = [];
  const context = Object.assign(state, {
    clearRect() {},
    beginPath() { state.lines = 0; },
    moveTo() {},
    lineTo() { state.lines++; },
    arc(x: number, y: number) { state.at = [x, y]; },
    stroke() { strokes.push({ colour: state.strokeStyle, alpha: state.globalAlpha, lines: state.lines }); },
    fill() { dots.push({ x: state.at[0]!, colour: state.fillStyle, alpha: state.globalAlpha }); },
    measureText: (text: string) => ({ width: text.length * 7 }),
    fillText(text: string) { names.push(text); },
  });
  paintGraph(context as unknown as CanvasRenderingContext2D, what, colours);
  return { dots, strokes, names };
}

describe('the picture', () => {
  it('draws the open note in the accent colour, a missing one as a ring, and skips what is outside', () => {
    const { dots, strokes, names } = draw(scene());
    expect(dots).toEqual([
      { x: 100, colour: 'accent', alpha: 1 },
      { x: 200, colour: 'dot', alpha: 1 },
      { x: 300, colour: 'back', alpha: 1 },
    ]);
    expect(strokes[0]).toEqual({ colour: 'line', alpha: 0.7, lines: 2 });
    expect(strokes.at(-1)).toMatchObject({ colour: 'dot' }); // the ring
    expect(names).toEqual(['Home', 'Plan', 'Nowhere']);
  });

  it('fades what does not touch the active note', () => {
    const { dots, strokes } = draw(scene({ active: 0 }));
    expect(dots.map((dot) => dot.alpha)).toEqual([1, 1, 0.18]);
    expect(strokes[1]).toEqual({ colour: 'accent', alpha: 0.9, lines: 1 });
  });

  it('gives a crowded place to the note with the most links, but always names the open and the active one', () => {
    const crowd = scene();
    crowd.graph.places = [[100, 100], [101, 100], [102, 100], [103, 100]];
    expect(draw({ ...crowd, current: undefined }).names).toEqual(['Plan']);
    expect(draw({ ...crowd, current: undefined, active: 2 }).names).toEqual(['Nowhere']);
    expect(draw(crowd).names).toEqual(['Home']);
  });

  it('does not put a name on the dot of another note', () => {
    const below = scene({ current: undefined });
    below.graph.places = [[100, 100], [100, 115], [400, 100], [500, 100]];
    expect(draw(below).names).not.toContain('Home');
  });

  it('cuts a long title', () => {
    const long = scene();
    long.graph.nodes[0]!.title = 'x'.repeat(50);
    expect(draw(long).names[0]).toBe(`${'x'.repeat(31)}…`);
  });

  it('draws a very big library', () => {
    const count = 2000;
    const big = scene({
      graph: {
        nodes: Array.from({ length: count }, (_, i) => ({ path: `${i}.md`, title: `n${i}`, tags: [] })),
        links: [],
        places: Array.from({ length: count }, (_, i) => [(i % 50) * 16, Math.floor(i / 50) * 15]),
      },
      degrees: Array(count).fill(0),
      neighbours: Array.from({ length: count }, () => new Set<number>()),
    });
    const { dots, names } = draw(big);
    expect(dots).toHaveLength(count);
    expect(names.length).toBeGreaterThan(50);
    expect(names.length).toBeLessThanOrEqual(400);
  });
});

it('finds by title and by the start of a tag', () => {
  const found = (...words: string[]): number[] =>
    brightNodes(scene({ words })).flatMap((bright, i) => (bright ? [i] : []));
  expect(found('pla')).toEqual([1]);
  expect(found('#work')).toEqual([1]);
  expect(found('#q3')).toEqual([]);
  expect(found('o', 'h')).toEqual([0, 2]);
});
