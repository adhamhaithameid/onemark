// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NoteGraph } from '../../src/note-index.js';
import { fitCamera, nearGraph, openGraph, placeInDirection, zoomCamera } from '../../src/shell/graph-view.js';

const graph = (): NoteGraph => ({
  nodes: [
    { path: 'Home.md', title: 'Home', tags: [] },
    { path: 'Plan.md', title: 'Plan', tags: ['work'] },
    { path: null, title: 'Nowhere', tags: [] },
    { path: 'Alone.md', title: 'Alone', tags: [] },
  ],
  links: [[0, 1], [1, 2]],
  places: [[0, 0], [100, 0], [200, 0], [0, 100]],
});

describe('the camera', () => {
  it('shows every place, with a margin', () => {
    const camera = fitCamera([[-500, 0], [500, 100]], 800, 600);
    expect(-500 * camera.scale + camera.x).toBeCloseTo(48);
    expect(500 * camera.scale + camera.x).toBeCloseTo(752);
    expect(50 * camera.scale + camera.y).toBeCloseTo(300);
  });

  it('works for no note, one note and a window without a size', () => {
    expect(fitCamera([], 800, 600)).toEqual({ x: 400, y: 300, scale: 1 });
    expect(fitCamera([[7, 7]], 800, 600).scale).toBe(2);
    expect(fitCamera([[0, 0], [9000, 1]], 0, 0).scale).toBe(0.05);
  });

  it('keeps the place under the pointer when it zooms', () => {
    const before = { x: 30, y: 40, scale: 1 };
    const after = zoomCamera(before, [130, 90], 2);
    expect((130 - after.x) / after.scale).toBeCloseTo(100);
    expect((90 - after.y) / after.scale).toBeCloseTo(50);
    expect(zoomCamera(before, [0, 0], 1000).scale).toBe(6);
  });
});

describe('the notes around one note', () => {
  it('keeps its links in both directions and nothing else', () => {
    const near = nearGraph(graph(), 1);
    expect(near.nodes.map((node) => node.title)).toEqual(['Plan', 'Home', 'Nowhere']);
    expect(near.links).toEqual([[1, 0], [0, 2]]);
    expect(near.places[0]).toEqual([0, 0]);
  });

  it('works for a note without links', () => {
    expect(nearGraph(graph(), 3)).toMatchObject({ nodes: [{ title: 'Alone' }], links: [], places: [[0, 0]] });
  });
});

it('an arrow goes to the nearest note in its direction', () => {
  const { places } = graph();
  expect(placeInDirection(places, 0, 1, 0)).toBe(1);
  expect(placeInDirection(places, 0, 0, 1)).toBe(3);
  expect(placeInDirection(places, 0, -1, 0)).toBeUndefined();
  expect(placeInDirection(places, 9, 1, 0)).toBeUndefined();
});

describe('the view', () => {
  const hooks = { current: 'Home.md' as string | undefined, onOpen: vi.fn(), onCreate: vi.fn() };
  const canvas = (): HTMLCanvasElement => document.querySelector('canvas')!;
  const key = (name: string): boolean =>
    canvas().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));

  beforeAll(() => {
    // jsdom has no canvas and no modal dialogs.
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  });
  beforeEach(() => {
    document.body.replaceChildren();
    vi.clearAllMocks();
  });

  it('goes from note to note with the keyboard, says them, and opens one', () => {
    openGraph(graph(), hooks);
    expect(canvas().getAttribute('aria-label')).toContain('3 notes and 2 links');
    key('ArrowRight'); // the first press starts at the open note
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Home, 1 link');
    key('ArrowRight');
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Plan, 2 links');
    key('Enter');
    expect(hooks.onOpen).toHaveBeenCalledWith('Plan.md');
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('offers to write a note that is only named by a link', () => {
    openGraph(graph(), hooks);
    for (const name of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter']) key(name);
    expect(hooks.onCreate).toHaveBeenCalledWith('Nowhere');
  });

  it('shows only the notes around the open one', () => {
    openGraph(graph(), hooks);
    document.querySelector<HTMLButtonElement>('[data-value="near"]')!.click();
    expect(canvas().getAttribute('aria-label')).toContain('2 notes and 1 link.');
  });

  it('has no choice of notes when none is open, and says when it is empty', () => {
    openGraph({ nodes: [], links: [], places: [] }, { ...hooks, current: undefined });
    expect(document.querySelector('[data-value="near"]')).toBeNull();
    expect(document.querySelector<HTMLElement>('.om-graph-empty')!.hidden).toBe(false);
    key('ArrowRight');
    key('Enter');
    expect(hooks.onOpen).not.toHaveBeenCalled();
  });
});
