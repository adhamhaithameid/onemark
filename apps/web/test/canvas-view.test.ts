// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { cardName, webLink } from '../src/canvas/canvas-cards.js';
import { parseCanvas, type Canvas, type CanvasNode } from '../src/canvas/canvas-file.js';
import { cssColour, openCanvas, type CanvasHooks, type CanvasView } from '../src/canvas/canvas-view.js';

const card = (id: string, x: number, more: Partial<CanvasNode> = {}): CanvasNode => ({
  id, type: 'text', text: id, x, y: 0, width: 100, height: 100, ...more,
});
let saved: Canvas;
let view: CanvasView;
let hooks: { [K in keyof CanvasHooks]: ReturnType<typeof vi.fn> };

function start(nodes: CanvasNode[], edges: unknown[] = []): void {
  saved = parseCanvas(JSON.stringify({ nodes, edges }));
  hooks = {
    draw: vi.fn(async (text: string) => Object.assign(document.createElement('div'), { innerHTML: text })),
    note: vi.fn(async (path: string) => (path === 'a.md' ? 'text of a' : null)),
    image: vi.fn(async (path: string) => (path === 'i.png' ? 'data:image/png;base64,AA' : null)),
    save: vi.fn((canvas: Canvas) => void (saved = canvas)),
    openNote: vi.fn(),
    follow: vi.fn(),
    openLink: vi.fn(),
    pickFile: vi.fn((pick: (path: string) => void) => pick('a.md')),
    ask: vi.fn(async () => 'named'),
    onClose: vi.fn(),
  };
  view = openCanvas('Test', saved, hooks as unknown as CanvasHooks);
}
const stage = (): HTMLElement => document.querySelector('.om-canvas')!;
const box = (id: string): HTMLElement => document.querySelector(`.om-card[data-id="${id}"]`)!;
const chosen = (): Array<string | undefined> => [...document.querySelectorAll<HTMLElement>('.om-card[data-chosen]')].map((b) => b.dataset['id']);
const press = (label: string): void => document.querySelector<HTMLElement>(`dialog [aria-label="${label}"]`)!.click();
const key = (target: Element, name: string, init: KeyboardEventInit = {}): boolean =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, ...init, bubbles: true, cancelable: true }));
const node = (id: string): CanvasNode | undefined => saved.nodes.find((n) => n.id === id);

function pointer(target: Element, type: string, x: number, y: number, init: { id?: number; shiftKey?: boolean } = {}): void {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, shiftKey: init.shiftKey ?? false });
  target.dispatchEvent(Object.assign(event, { pointerId: init.id ?? 1, pointerType: 'mouse' }));
}
/** From one element to another; jsdom has no layout, so the target says where it ends. */
function drag(from: Element, dx: number, dy: number, to: Element = from): void {
  pointer(from, 'pointerdown', 0, 0);
  pointer(from, 'pointermove', dx, dy);
  pointer(to, 'pointerup', dx, dy);
}
const tap = (target: Element, shiftKey = false): void => {
  pointer(target, 'pointerdown', 0, 0, { shiftKey });
  pointer(target, 'pointerup', 0, 0, { shiftKey });
};
const doubleClick = (target: Element): boolean => target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
beforeEach(() => {
  // With a size, one pixel of the screen is one of the page.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(2000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(2000);
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('cards', () => {
  it('show text, notes, images, links and groups, and say what is missing', async () => {
    start([
      card('t', 0, { text: 'hello' }), card('n', 0, { type: 'file', file: 'a.md' }), card('x', 0, { type: 'file', file: 'gone.md' }),
      card('i', 0, { type: 'file', file: 'i.png' }), card('p', 0, { type: 'file', file: 'b.pdf' }),
      card('l', 0, { type: 'link', url: 'https://x.dev/a' }), card('g', 0, { type: 'group', label: 'Mine' }),
    ]);
    await vi.waitFor(() => expect(box('n').textContent).toBe('a.mdtext of a'));
    expect(box('t').textContent).toBe('hello');
    expect(box('x').textContent).toContain('not in the library');
    expect(box('i').querySelector('img')?.alt).toBe('i.png');
    expect(box('p').textContent).toBe('b.pdf');
    expect(box('l').textContent).toBe('x.devhttps://x.dev/a');
    expect(box('g').textContent).toBe('Mine');
    expect(box('g').getAttribute('aria-label')).toBe('Group: Mine');
    expect(cardName(card('e', 0, { text: ' ' }))).toBe('Card: empty');
  });

  it('take only safe colours and links from a file', () => {
    expect(cssColour('4')).toBe('var(--om-canvas-4)');
    expect(cssColour('#Ff0000')).toBe('#Ff0000');
    for (const bad of [undefined, '9', 'red', '#ff;x', 'url(https://e.example)', 'var(--x)']) expect(cssColour(bad)).toBeUndefined();
    expect(webLink('HTTPS://x.dev')).toBe('HTTPS://x.dev');
    for (const bad of [undefined, 'javascript:alert(1)', 'file:///etc', '//x.dev', ' https://x.dev']) expect(webLink(bad)).toBeUndefined();
  });
});

describe('the pointer', () => {
  it('moves the chosen cards together, and Undo and Redo go back and forward', () => {
    start([card('a', 0), card('b', 300), card('c', 600)]);
    tap(box('a'));
    tap(box('b'), true);
    expect(chosen()).toEqual(['a', 'b']);
    drag(box('a'), 40, 10);
    expect([node('a')!.x, node('a')!.y, node('b')!.x, node('c')!.x]).toEqual([40, 10, 340, 600]);
    press('Undo');
    expect(node('a')!.x).toBe(0);
    press('Redo');
    expect(node('b')!.x).toBe(340);
    tap(box('b'), true);
    expect(chosen()).toEqual(['a']);
    tap(stage());
    expect(chosen()).toEqual([]);
  });

  it('a drag of a card that is not chosen moves only that one, and a small movement is a click', () => {
    start([card('a', 0), card('b', 300)]);
    tap(box('a'));
    drag(box('b'), 50, 0);
    expect([node('a')!.x, node('b')!.x]).toEqual([0, 350]);
    drag(box('a'), 2, 1);
    expect(node('a')!.x).toBe(0);
  });

  it('changes the size, not below a minimum', () => {
    start([card('a', 0)]);
    drag(box('a').querySelector('.om-card-corner')!, 50, 20);
    expect(node('a')).toMatchObject({ width: 150, height: 120, x: 0 });
    drag(box('a').querySelector('.om-card-corner')!, -900, -900);
    expect(node('a')).toMatchObject({ width: 60, height: 60 });
  });

  it('draws a line to a card, or to a new card on the empty page', () => {
    start([card('a', 0), card('b', 300)]);
    const dot = box('a').querySelector('[data-side="right"]')!;
    drag(dot, 200, 0, box('b'));
    expect(saved.edges[0]).toMatchObject({ fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'left' });
    drag(dot, 100, 300, stage());
    expect(saved.nodes).toHaveLength(3);
    expect(saved.edges).toHaveLength(2);
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
  });

  it('two fingers zoom and do not move a card, and a cancelled drag goes back', () => {
    start([card('a', 0)]);
    const at = (): string => document.querySelector<HTMLElement>('.om-canvas-world')!.style.transform;
    const before = at();
    pointer(box('a'), 'pointerdown', 0, 0);
    pointer(box('a'), 'pointermove', 30, 0);
    pointer(stage(), 'pointerdown', 100, 0, { id: 2 });
    pointer(stage(), 'pointermove', 170, 0, { id: 2 });
    pointer(stage(), 'pointerup', 170, 0, { id: 2 });
    pointer(stage(), 'pointerup', 30, 0);
    expect(at()).not.toBe(before);
    expect(node('a')!.x).toBe(0);
    pointer(box('a'), 'pointerdown', 0, 0);
    pointer(box('a'), 'pointermove', 90, 0);
    pointer(box('a'), 'pointercancel', 90, 0);
    expect(box('a').style.left).toBe('0px');
    expect(hooks.save).not.toHaveBeenCalled();
  });

  it('the wheel moves the page, and with Ctrl it zooms', () => {
    start([card('a', 0)]);
    const world = document.querySelector<HTMLElement>('.om-canvas-world')!;
    const wheel = (ctrlKey: boolean): void => {
      const event = new WheelEvent('wheel', { deltaY: 50, ctrlKey, bubbles: true, cancelable: true });
      stage().dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    wheel(false);
    expect(world.style.transform).toContain('scale(1)');
    wheel(true);
    expect(world.style.transform).not.toContain('scale(1)');
  });
});

describe('text and links', () => {
  it('a double-click edits, and Escape keeps the text and the canvas', async () => {
    start([card('a', 0)]);
    doubleClick(box('a'));
    const field = document.querySelector('textarea')!;
    field.value = '# New';
    expect(key(field, 'Delete')).toBe(true); // the key stays in the field
    key(field, 'Escape');
    expect(node('a')!.text).toBe('# New');
    expect(document.querySelector('dialog')).not.toBeNull();
    doubleClick(stage());
    expect(saved.nodes).toHaveLength(2);
    document.querySelector('textarea')!.dispatchEvent(new Event('blur'));
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('a link never moves the app: it asks, or opens the note', async () => {
    start([card('a', 0, { text: '<a href="https://x.dev">w</a><a href="#" data-note="Plan" data-heading="Top">n</a><a href="javascript:1">j</a>' })]);
    const links = await vi.waitFor(() => {
      const found = [...box('a').querySelectorAll('a')];
      expect(found).toHaveLength(3);
      return found;
    });
    for (const link of links) expect(link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false);
    tap(links[2]!);
    expect(hooks.openLink).not.toHaveBeenCalled();
    tap(links[0]!);
    expect(hooks.openLink).toHaveBeenCalledWith('https://x.dev');
    tap(links[1]!);
    expect(hooks.follow).toHaveBeenCalledWith('Plan', 'Top');
    await vi.waitFor(() => expect(hooks.onClose).toHaveBeenCalled());
  });

  it('opens a note and a web page, and not a bad link', () => {
    start([card('n', 0, { type: 'file', file: 'a.md' }), card('l', 0, { type: 'link', url: 'https://x.dev' }), card('j', 0, { type: 'link', url: 'javascript:1' })]);
    doubleClick(box('j'));
    expect(hooks.openLink).not.toHaveBeenCalled();
    doubleClick(box('l'));
    expect(hooks.openLink).toHaveBeenCalledWith('https://x.dev');
    doubleClick(box('n'));
    expect(hooks.openNote).toHaveBeenCalledWith('a.md');
  });
});

describe('without a drag', () => {
  it('the keyboard moves, sizes, connects, edits and deletes', () => {
    start([card('a', 0), card('b', 300)]);
    box('a').focus();
    expect(chosen()).toEqual(['a']);
    key(box('a'), 'ArrowRight');
    key(box('a'), 'ArrowDown', { shiftKey: true });
    expect(node('a')).toMatchObject({ x: 20, y: 0, height: 120 });
    press('Connect to another card');
    expect(document.querySelector('[role="status"]')?.textContent).toContain('Choose the card');
    box('b').focus();
    key(box('b'), 'Enter');
    expect(saved.edges).toHaveLength(1);
    key(box('b'), 'Enter');
    expect(document.querySelector('textarea')).not.toBeNull();
    key(document.querySelector('textarea')!, 'Enter', { ctrlKey: true });
    key(box('b'), 'a', { ctrlKey: true });
    expect(chosen()).toEqual(['a', 'b']);
    key(box('b'), 'Delete');
    expect([saved.nodes.length, saved.edges.length]).toEqual([0, 0]);
    key(stage(), 'z', { ctrlKey: true });
    expect([saved.nodes.length, saved.edges.length]).toEqual([2, 1]);
    key(stage(), 'z', { ctrlKey: true, shiftKey: true });
    expect(saved.nodes).toHaveLength(0);
  });

  it('Escape ends Connect, then the choice, and then it is for the window', () => {
    start([card('a', 0)]);
    box('a').focus();
    press('Connect to another card');
    expect(key(box('a'), 'Escape')).toBe(false);
    expect(chosen()).toEqual([]);
    expect(key(stage(), 'Escape')).toBe(true);
  });

  it('the buttons add cards and notes, make a group, name it and colour it', async () => {
    start([card('a', 0), card('b', 300)]);
    key(stage(), 'a', { ctrlKey: true });
    press('Put in a group');
    expect(saved.nodes[0]).toMatchObject({ type: 'group', x: -24, y: -24, width: 448, height: 148 });
    await vi.waitFor(() => expect(saved.nodes[0]!.label).toBe('named'));
    press('Green');
    expect(saved.nodes[0]!.color).toBe('4');
    press('Green');
    expect(saved.nodes[0]!.color).toBeUndefined();
    drag(box(saved.nodes[0]!.id), 10, 0);
    expect(node('b')!.x).toBe(310); // it moves with its group
    press('Add a note or an image');
    expect(saved.nodes.at(-1)).toMatchObject({ type: 'file', file: 'a.md' });
    press('New card');
    expect(saved.nodes).toHaveLength(5);
  });

  it('chooses, names and deletes a line', async () => {
    start([card('a', 0), card('b', 300)], [{ id: 'e', fromNode: 'a', toNode: 'b', fromEnd: 'arrow', color: '1' }]);
    const line = (): Element => document.querySelector('.om-canvas-lines [data-id="e"]')!;
    expect(line().querySelectorAll('.om-canvas-arrow')).toHaveLength(2);
    tap(line().querySelector('.om-canvas-hit')!);
    expect(line().hasAttribute('data-chosen')).toBe(true);
    press('Name');
    await vi.waitFor(() => expect(line().querySelector('text')?.textContent).toBe('named'));
    press('Delete');
    expect([saved.nodes.length, saved.edges.length]).toEqual([2, 0]);
  });
});

it('shows the version of another program, without the old Undo', () => {
  start([card('a', 0)]);
  drag(box('a'), 50, 0);
  view.replace(parseCanvas(JSON.stringify({ nodes: [card('z', 5)] })));
  expect([...document.querySelectorAll<HTMLElement>('.om-card')].map((b) => b.dataset['id'])).toEqual(['z']);
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!.disabled).toBe(true);
  view.close();
  expect(document.querySelector('dialog')).toBeNull();
});
