// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountVirtualisedBlocks, shouldVirtualise } from '../src/block-virtualiser.js';

type Entry = { target: Element; isIntersecting: boolean; boundingClientRect?: { height: number } };
let see: (entries: Entry[]) => void;
let observed: Element[];
let options: unknown;
let pane: HTMLElement;

beforeEach(() => {
  observed = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: Entry[]) => void, given: unknown) {
        see = callback;
        options = given;
      }
      observe(target: Element): void {
        observed.push(target);
      }
      disconnect(): void {}
    },
  );
  pane = document.createElement('div');
  // The first chunk is 100 px tall.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 100 } as DOMRect);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const units = Array.from({ length: 100 }, (_, i) => `<p>${String(i).padStart(93, '0')}</p>`); // 100 bytes each
const slots = (): HTMLElement[] => [...pane.children] as HTMLElement[];

describe('mountVirtualisedBlocks', () => {
  it('gives a search the text of what is not on the page, and mounts it on demand', () => {
    const render = vi.fn((blocks: readonly string[]) => blocks.join(''));
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const parts = mountVirtualisedBlocks(pane, units, { render }).parts();
    expect(parts[0]!.element()).toBe(slots()[0]);
    expect(parts[5]!.element()).toBeUndefined();
    expect(parts[5]!.inert().textContent).toMatch(/0015\s+0+16\s+0+17$/);
    expect(parts[5]!.inert()).toBe(parts[5]!.inert());
    expect(render).toHaveBeenCalledTimes(1);
    expect(parts[5]!.reveal()).toBe(slots()[5]);
    expect(parts[5]!.element()!.textContent).toContain('0016');
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('renders the first chunk only, and gives the others a height from it', () => {
    const render = vi.fn((blocks: readonly string[]) => blocks.join(''));
    mountVirtualisedBlocks(pane, units, { render });
    expect(render).toHaveBeenCalledTimes(1);
    expect(slots()).toHaveLength(34); // 10,000 bytes / 40, in steps of 100
    expect(slots()[0]!.style.minHeight).toBe('');
    expect(slots()[0]!.childElementCount).toBe(3);
    expect(slots()[1]!.childElementCount).toBe(0);
    const [height, last] = [slots()[1]!, slots().at(-1)!].map((s) => parseFloat(s.style.minHeight));
    expect(height).toBeCloseTo(100, -1);
    expect(last).toBeCloseTo(33, -1); // one unit, a third of the height
    expect(observed).toEqual(slots());
    expect(options).toEqual({ root: pane, rootMargin: '2000px 0px' });
  });

  it('mounts a slot that comes near, once, and keeps its height when it leaves', () => {
    const render = vi.fn((blocks: readonly string[]) => blocks.join(''));
    const mounted = vi.fn();
    mountVirtualisedBlocks(pane, units, { render, mounted });
    const slot = slots()[5]!;
    see([{ target: slot, isIntersecting: false }]); // not mounted yet: nothing to do
    see([{ target: slot, isIntersecting: true }, { target: slot, isIntersecting: true }]);
    expect(slot.childElementCount).toBe(3);
    expect(slot.style.minHeight).toBe('');
    expect(mounted.mock.calls.map(([s]) => s)).toEqual([slots()[0], slot]);
    see([{ target: slot, isIntersecting: false, boundingClientRect: { height: 77 } }]);
    expect(slot.childElementCount).toBe(0);
    expect(slot.style.minHeight).toBe('77px');
    see([{ target: slot, isIntersecting: true }]);
    expect(slot.childElementCount).toBe(3);
    expect(render).toHaveBeenCalledTimes(2); // sanitised once per chunk
  });

  it('gives the whole note, each block once and in order', () => {
    const all = mountVirtualisedBlocks(pane, units, { render: (blocks) => blocks.join('') }).fullHtml();
    expect(all.replace(/\n/g, '')).toBe(units.join(''));
  });

  it('guesses a height when the page has no layout', () => {
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({ height: 0 } as DOMRect);
    mountVirtualisedBlocks(pane, units, { render: (blocks) => blocks.join('') });
    expect(parseFloat(slots()[1]!.style.minHeight)).toBeCloseTo(60, -1);
  });

  it('starts above the limit, not at it', () => {
    expect([10, 11].map((size) => shouldVirtualise(size, 10))).toEqual([false, true]);
  });

  it('says what is missing in an old browser', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    expect(() => mountVirtualisedBlocks(pane, units, { render: (blocks) => blocks.join('') })).toThrow('requires IntersectionObserver');
  });
});
