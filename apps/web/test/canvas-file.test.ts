import { describe, expect, it } from 'vitest';

import {
  addNodes, changeEdges, changeNodes, connect, edgeCurve, EMPTY_CANVAS, moveFiles, newId, parseCanvas, removeItems,
  serialiseCanvas, sidePoint, sideTowards, withGroupContent, type Canvas, type CanvasNode,
} from '../src/canvas/canvas-file.js';

const card = (id: string, x = 0, y = 0, more: Partial<CanvasNode> = {}): CanvasNode => ({
  id, type: 'text', text: id, x, y, width: 100, height: 50, ...more,
});
const canvasOf = (...nodes: CanvasNode[]): Canvas => addNodes(EMPTY_CANVAS, ...nodes);

describe('the file', () => {
  it('keeps every field and every card that this app does not know', () => {
    const data = {
      metadata: { version: '9' },
      nodes: [
        { id: 'new', type: 'video', x: 1, y: 1, width: 1, height: 1, src: 'a.mp4' },
        { id: 'a', type: 'text', text: 'hi', x: 0, y: 0, width: 10, height: 10, styleAttributes: { shape: 'pill' } },
      ],
      edges: [{ id: 'odd', fromNode: 'a', toNode: 'new', fromSide: 'middle' }],
    };
    const canvas = parseCanvas(JSON.stringify(data));
    expect(canvas.nodes.map((node) => node.id)).toEqual(['a']);
    expect(canvas.edges).toEqual([]);
    expect(JSON.parse(serialiseCanvas(canvas))).toEqual(data);
    const moved = changeNodes(canvas, new Set(['a']), () => ({ x: 5 }));
    expect(JSON.parse(serialiseCanvas(moved)).nodes[1]).toMatchObject({ x: 5, styleAttributes: { shape: 'pill' } });
  });

  it('is empty for an empty file, and refuses what is no canvas', () => {
    expect(parseCanvas(' \n')).toBe(EMPTY_CANVAS);
    expect(parseCanvas('{}').nodes).toEqual([]);
    for (const text of ['{', '# Note', '[]', 'null', '5', '{"nodes":{}}', '{"edges":"x"}']) {
      expect(() => parseCanvas(text), text).toThrow(/^The file is not/);
    }
  });

  it.each([
    [{ ...card('a'), x: '1' }],
    [{ ...card('a'), width: null }],
    [{ ...card('a'), text: undefined }],
    [{ ...card('a'), type: 'file' }],
    [{ ...card('a'), type: 'link', url: 5 }],
    [{ ...card('a'), color: 3 }],
    [null],
    ['text'],
  ])('does not draw the broken card %j, and keeps it', (node) => {
    const canvas = parseCanvas(JSON.stringify({ nodes: [node] }));
    expect(canvas.nodes).toEqual([]);
    expect(canvas.rest.nodes).toHaveLength(1);
  });
});

describe('changes', () => {
  it('make a new value and leave the old one', () => {
    const before = canvasOf(card('a'), card('b'));
    const after = changeNodes(before, new Set(['b']), (node) => ({ x: node.x + 7 }));
    expect([before.nodes[1]!.x, after.nodes[1]!.x]).toEqual([0, 7]);
    expect(after.nodes[0]).toBe(before.nodes[0]);
  });

  it('connect two cards once, and never a card with itself', () => {
    const one = connect(canvasOf(card('a'), card('b')), { fromNode: 'a', toNode: 'b' });
    expect(one.edges).toHaveLength(1);
    expect(connect(one, { fromNode: 'a', toNode: 'b' })).toBe(one);
    expect(connect(one, { fromNode: 'a', toNode: 'a' })).toBe(one);
    expect(connect(one, { fromNode: 'b', toNode: 'a' }).edges).toHaveLength(2);
    expect(changeEdges(one, new Set([one.edges[0]!.id]), () => ({ label: 'x' })).edges[0]!.label).toBe('x');
  });

  it('remove a card with its lines, or only a line', () => {
    let canvas = connect(canvasOf(card('a'), card('b'), card('c')), { fromNode: 'a', toNode: 'b' });
    canvas = connect(canvas, { fromNode: 'b', toNode: 'c' });
    expect(removeItems(canvas, new Set(['a'])).edges).toHaveLength(1);
    const line = removeItems(canvas, new Set([canvas.edges[0]!.id]));
    expect([line.nodes.length, line.edges.length]).toEqual([3, 1]);
  });

  it('move what lies in a group, and not what only touches it', () => {
    const canvas = canvasOf(
      card('g', 0, 0, { type: 'group', width: 300, height: 300 }), card('in', 10, 10), card('edge', 250, 10), card('out', 900, 0),
    );
    expect([...withGroupContent(canvas, new Set(['g']))]).toEqual(['g', 'in']);
    expect([...withGroupContent(canvas, new Set(['in']))]).toEqual(['in']);
  });

  it('follow a renamed note and folder, and nothing similar', () => {
    const file = (id: string, path: string) => card(id, 0, 0, { type: 'file', file: path });
    const canvas = canvasOf(file('1', 'docs/a.md'), file('2', 'docsx/a.md'), card('3'));
    expect(moveFiles(canvas, 'docs', 'new')!.nodes.map((node) => node.file)).toEqual(['new/a.md', 'docsx/a.md', undefined]);
    expect(moveFiles(canvas, 'docs/a.md', 'b.md')!.nodes[0]!.file).toBe('b.md');
    expect(moveFiles(canvas, 'gone', 'x')).toBeNull();
  });

  it('get ids as Obsidian writes them', () => {
    expect(newId()).toMatch(/^[0-9a-f]{16}$/);
    expect(newId()).not.toBe(newId());
  });
});

describe('lines', () => {
  const [a, b] = [card('a'), card('b', 300, 0)];
  it('start and end in the middle of the sides that look at each other', () => {
    expect(sidePoint(a, 'top')).toEqual([50, 0]);
    expect(sidePoint(a, 'right')).toEqual([100, 25]);
    expect(['right', 'left', 'top', 'bottom'].map((_, i) => sideTowards(a, [[900, 0], [-900, 0], [50, -99], [50, 99]][i] as [number, number])))
      .toEqual(['right', 'left', 'top', 'bottom']);
    const nodes = new Map([a, b].map((node) => [node.id, node]));
    const curve = edgeCurve({ id: 'e', fromNode: 'a', toNode: 'b' }, nodes)!;
    expect([curve.start, curve.end]).toEqual([{ at: [100, 25], side: 'right' }, { at: [300, 25], side: 'left' }]);
    expect(curve.middle).toEqual([200, 25]);
    expect(curve.path).toBe('M100,25C200,25 200,25 300,25');
    expect(edgeCurve({ id: 'e', fromNode: 'a', toNode: 'b', fromSide: 'bottom' }, nodes)!.start.at).toEqual([50, 50]);
    expect(edgeCurve({ id: 'e', fromNode: 'a', toNode: 'gone' }, nodes)).toBeUndefined();
  });
});
