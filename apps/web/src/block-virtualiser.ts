/**
 * Preview virtualisation (perf ladder rung 4, onemark-7et.2). Above the
 * threshold the page holds a list of slots, and only the slots near the
 * screen hold content.
 *
 * A slot is a chunk of many blocks, not one block. One slot per block made
 * 18,000 elements for a 1 MB note, and because an empty slot has no height,
 * all of them counted as visible: each mounted and forced a layout, for 13 of
 * the 17 seconds that the note took to open. A chunk has an estimated height
 * from the start, and the observer reports real heights without a layout.
 *
 * `render` runs when a chunk mounts, so sanitising is lazy too. Nothing
 * enters the page without it.
 *
 * Blocks arrive grouped by `groupStraddlingBlocks` (ADR-0023): a unit is the
 * smallest HTML that can be mounted alone. Without IntersectionObserver the
 * caller mounts everything.
 */

import { joinBlocks } from '@onemark/renderer';

import type { FindPart } from './find-text.js';

export const VIRTUALISE_THRESHOLD_BYTES = 200_000;

/** HTML per slot: a few screens of text. */
const CHUNK_BYTES = 16_000;
/** Pixels per byte of HTML before the first chunk is measured. */
const GUESSED_HEIGHT_PER_BYTE = 0.2;

export interface BlockVirtualiser {
  /** The chunks of the note, for a search. */
  parts(): FindPart[];
  /** The HTML of the whole note. Sanitises what was never on screen. */
  fullHtml(): string;
  destroy(): void;
}

interface ObserverEntry {
  target: Element;
  isIntersecting: boolean;
  boundingClientRect?: { height: number };
}

type IntersectionObserverCtor = new (
  callback: (entries: ObserverEntry[]) => void,
  options?: { root?: Element | null; rootMargin?: string },
) => { observe(target: Element): void; disconnect(): void };

/** Joins units into chunks. A small note still gets enough chunks to test. */
function chunk(units: readonly string[]): string[][] {
  const total = units.reduce((sum, unit) => sum + unit.length, 0);
  const size = Math.min(CHUNK_BYTES, total / 40);
  const chunks: string[][] = [];
  let current: string[] = [];
  let length = 0;
  for (const unit of units) {
    current.push(unit);
    length += unit.length;
    if (length < size) continue;
    chunks.push(current);
    current = [];
    length = 0;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export function mountVirtualisedBlocks(
  pane: HTMLElement,
  units: readonly string[],
  hooks: {
    /** Unsafe blocks in, HTML that may enter the page out. */
    render(unsafe: readonly string[]): string;
    mounted?: (slot: HTMLElement) => void;
  },
): BlockVirtualiser {
  const chunks = chunk(units);
  const rendered = new Map<number, string>();
  const htmlOf = (index: number): string => {
    let html = rendered.get(index);
    if (html === undefined) {
      html = hooks.render(chunks[index] as string[]);
      rendered.set(index, html);
    }
    return html;
  };

  const slots = chunks.map((_, index) => {
    const slot = pane.ownerDocument.createElement('div');
    slot.dataset['onemarkBlock'] = String(index);
    return slot;
  });
  const mount = (slot: HTMLElement): void => {
    if (slot.hasAttribute('data-onemark-mounted')) return;
    slot.innerHTML = htmlOf(Number(slot.dataset['onemarkBlock']));
    slot.setAttribute('data-onemark-mounted', '');
    slot.style.minHeight = '';
    hooks.mounted?.(slot);
  };

  // The first chunk is on screen at once, and it tells how tall text is here.
  const first = slots[0];
  if (first) mount(first);
  pane.replaceChildren(...slots);
  const measured = first ? first.getBoundingClientRect().height : 0;
  const bytes = chunks.map((blocks) => blocks.reduce((sum, block) => sum + block.length, 0));
  const perByte = measured > 0 && bytes[0] ? measured / bytes[0] : GUESSED_HEIGHT_PER_BYTE;
  slots.forEach((slot, index) => {
    if (index > 0) slot.style.minHeight = `${Math.round((bytes[index] as number) * perByte)}px`;
  });

  const Observer = (globalThis as { IntersectionObserver?: IntersectionObserverCtor }).IntersectionObserver;
  if (!Observer) throw new Error('virtualisation requires IntersectionObserver');
  const observer = new Observer(
    (entries) => {
      for (const { target, isIntersecting, boundingClientRect } of entries) {
        const slot = target as HTMLElement;
        if (isIntersecting) mount(slot);
        else if (slot.hasAttribute('data-onemark-mounted')) {
          // Keep the height, so the text on screen does not move.
          if (boundingClientRect) slot.style.minHeight = `${boundingClientRect.height}px`;
          slot.replaceChildren();
          slot.removeAttribute('data-onemark-mounted');
        }
      }
    },
    // Two screens ahead: a fast scroll lands on content.
    { root: pane, rootMargin: '2000px 0px' },
  );
  for (const slot of slots) observer.observe(slot);

  const isMounted = (slot: HTMLElement): boolean => slot.hasAttribute('data-onemark-mounted');
  const inert = new Map<number, HTMLElement>();
  const parts = slots.map((slot, index): FindPart => ({
    element: () => (isMounted(slot) ? slot : undefined),
    inert() {
      let body = inert.get(index);
      if (!body) {
        // The HTML from before the sanitiser, only to read its text: a
        // document of its own runs nothing and loads nothing.
        body = new DOMParser().parseFromString(joinBlocks(chunks[index] as string[]), 'text/html').body;
        inert.set(index, body);
      }
      return body;
    },
    reveal() {
      if (!isMounted(slot)) {
        mount(slot);
        slot.scrollIntoView({ block: 'nearest' });
      }
      return slot;
    },
  }));

  return {
    parts: () => parts,
    fullHtml: () => joinBlocks(chunks.map((_, index) => htmlOf(index))),
    destroy: () => observer.disconnect(),
  };
}

export function shouldVirtualise(totalBytes: number, threshold: number = VIRTUALISE_THRESHOLD_BYTES): boolean {
  return totalBytes > threshold;
}

export function intersectionObserverAvailable(): boolean {
  return typeof globalThis.IntersectionObserver === 'function';
}
