// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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

  describe('with the pointer', () => {
    // jsdom has no layout and no PointerEvent.
    const pointer = (type: string, x: number, y: number, id = 1, pointerType = 'mouse'): void => {
      const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
      Object.assign(event, { pointerId: id, pointerType });
      canvas().dispatchEvent(event);
    };
    /** Opens the graph in a box of 896 × 600: 200 × 100 places at scale 2 (the limit). */
    const start = (data = graph()): NoteGraph => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(896);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
      openGraph(data, hooks);
      return data;
    };
    // Home is at 248,200 on the screen, Plan at 448,200, Nowhere at 648,200.
    afterEach(() => vi.restoreAllMocks());

    it('a click opens the note below it, and a click beside a note does nothing', () => {
      start();
      pointer('pointerdown', 350, 400);
      pointer('pointerup', 350, 400);
      expect(document.querySelector('dialog')).not.toBeNull();
      pointer('pointerdown', 448, 200);
      pointer('pointerup', 448, 200);
      expect(hooks.onOpen).toHaveBeenCalledWith('Plan.md');
    });

    it('a finger needs less aim than a mouse', () => {
      start();
      pointer('pointerdown', 470, 200);
      pointer('pointerup', 470, 200);
      expect(hooks.onOpen).not.toHaveBeenCalled();
      pointer('pointerdown', 470, 200, 1, 'touch');
      pointer('pointerup', 470, 200, 1, 'touch');
      expect(hooks.onOpen).toHaveBeenCalledWith('Plan.md');
    });

    it('a drag moves the picture and opens nothing', () => {
      start();
      pointer('pointerdown', 350, 400);
      pointer('pointermove', 450, 400);
      pointer('pointerup', 450, 400);
      pointer('pointerdown', 548, 200); // Plan moved with it
      pointer('pointerup', 548, 200);
      expect(hooks.onOpen).toHaveBeenCalledWith('Plan.md');
    });

    it('a drag on a note moves that note only', () => {
      const data = start();
      pointer('pointerdown', 448, 200);
      pointer('pointermove', 468, 240);
      pointer('pointerup', 468, 240);
      expect(data.places).toEqual([[0, 0], [110, 20], [200, 0], [0, 100]]);
      expect(hooks.onOpen).not.toHaveBeenCalled();
    });

    it('two fingers zoom around the finger that rests', () => {
      start();
      pointer('pointerdown', 248, 200, 1, 'touch');
      pointer('pointerdown', 348, 200, 2, 'touch');
      pointer('pointermove', 448, 200, 2, 'touch'); // twice the distance
      pointer('pointerup', 448, 200, 2, 'touch');
      pointer('pointercancel', 248, 200, 1, 'touch');
      pointer('pointerdown', 648, 200, 3, 'touch'); // Plan: twice as far from Home
      pointer('pointerup', 648, 200, 3, 'touch');
      expect(hooks.onOpen).toHaveBeenCalledWith('Plan.md');
    });

    it('the wheel zooms, and the button shows all again', () => {
      start();
      const wheel = new WheelEvent('wheel', { deltaY: -500, clientX: 248, clientY: 200, cancelable: true });
      canvas().dispatchEvent(wheel);
      expect(wheel.defaultPrevented).toBe(true);
      pointer('pointerdown', 448, 200);
      pointer('pointerup', 448, 200);
      expect(hooks.onOpen).not.toHaveBeenCalled(); // Plan is further away now
      document.querySelector<HTMLButtonElement>('[aria-label="Show all"]')!.click();
      pointer('pointerdown', 448, 200);
      pointer('pointerup', 448, 200);
      expect(hooks.onOpen).toHaveBeenCalledWith('Plan.md');
    });

    it('shows a hand over a note, and + - 0 zoom with the keyboard', () => {
      start();
      pointer('pointermove', 448, 200);
      expect(canvas().style.cursor).toBe('pointer');
      pointer('pointermove', 350, 400);
      expect(canvas().style.cursor).toBe('grab');
      pointer('pointermove', 448, 200);
      pointer('pointerleave', 0, 0);
      for (const name of ['+', '-', '0', '+']) key(name);
      pointer('pointermove', 448, 200); // around the middle, 448,300: 1.25 times further
      expect(canvas().style.cursor).toBe('grab');
      pointer('pointermove', 448, 175);
      expect(canvas().style.cursor).toBe('pointer');
    });

    it('brings a chosen note into the window', () => {
      start({ ...graph(), places: [[0, 0], [9000, 0], [9100, 0], [0, 100]] });
      for (let i = 0; i < 12; i++) key('+');
      key('ArrowRight');
      key('ArrowRight');
      pointer('pointermove', 448, 300);
      expect(canvas().style.cursor).toBe('pointer');
    });

    it('finds while you type', () => {
      start();
      const field = document.querySelector<HTMLInputElement>('.om-graph-search')!;
      field.value = 'plan';
      field.dispatchEvent(new Event('input'));
      expect(document.querySelector('dialog')).not.toBeNull();
    });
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
