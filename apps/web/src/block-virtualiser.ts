/**
 * Preview virtualisation (perf ladder rung 4, onemark-7et.2; ADR-0019 ladder
 * item 4). Above the threshold the preview mounts a *window* of the
 * document's sanitised top-level blocks: each block occupies a placeholder
 * `<div>` that holds its measured height when far from the viewport and its
 * real HTML when near. The savings are structural — the DOM carries a bounded
 * number of live subtrees regardless of document size — and they stack with
 * the off-thread pipeline of rungs 1–3, which still produces the HTML.
 *
 * Blocks arrive as sanitised units already grouped by `groupStraddlingBlocks`
 * (ADR-0023): a unit is the smallest HTML that can be mounted alone. Math and
 * mermaid hydration runs per mount, after the unit enters the DOM — the same
 * order the whole-document path uses (sanitise, then hydrate).
 *
 * Without IntersectionObserver the caller mounts everything (jsdom, old
 * webviews): virtualisation is an enhancement, never a render risk.
 */

export const VIRTUALISE_THRESHOLD_BYTES = 200_000;

export interface BlockVirtualiser {
  /** The full, joined HTML of every block — what `previewHtml()` must return. */
  fullHtml: string;
  destroy(): void;
}

type IntersectionObserverLike = {
  observe(target: Element): void;
  unobserve(target: Element): void;
  disconnect(): void;
};

type IntersectionObserverCtor = new (
  callback: (entries: { target: Element; isIntersecting: boolean }[]) => void,
  options?: { rootMargin?: string },
) => IntersectionObserverLike;

/**
 * Mounts the sanitised units as a virtualised preview and returns the
 * full-document HTML plus the teardown.
 *
 * `prepare` transforms a unit's HTML just before it enters the DOM (math
 * hydration — a string-level pass, so it stays per-mount); `mounted` runs
 * after a unit is in the DOM (mermaid hydration needs the live element).
 */
export function mountVirtualisedBlocks(
  pane: HTMLElement,
  units: string[],
  hooks: {
    prepare?: (unit: string, index: number) => string;
    mounted?: (slot: HTMLElement) => void;
  } = {},
): BlockVirtualiser {
  // A fresh render replaces the previous one — the whole-document path's
  // innerHTML assignment self-clears, and the virtualised path must too,
  // or consecutive renders would accumulate stale blocks.
  pane.replaceChildren();
  // Each placeholder reserves its block's rendered height once measured, so
  // proportional scroll sync and the scrollbar stay stable while unmounted.
  const slots: HTMLElement[] = units.map((_, index) => {
    const slot = pane.ownerDocument.createElement('div');
    slot.dataset['onemarkBlock'] = String(index);
    pane.appendChild(slot);
    return slot;
  });

  const mountUnit = (slot: HTMLElement): void => {
    const index = Number(slot.dataset['onemarkBlock']);
    const unit = units[index];
    if (unit === undefined || slot.hasAttribute('data-onemark-mounted')) return;
    slot.innerHTML = hooks.prepare ? hooks.prepare(unit, index) : unit;
    slot.setAttribute('data-onemark-mounted', '');
    // Reserve the measured height so unmounting below cannot shift scroll.
    slot.style.minHeight = `${slot.getBoundingClientRect().height}px`;
    hooks.mounted?.(slot);
  };

  const unmountUnit = (slot: HTMLElement): void => {
    if (!slot.hasAttribute('data-onemark-mounted')) return;
    slot.innerHTML = '';
    slot.removeAttribute('data-onemark-mounted');
  };

  const observerCtor = (globalThis as { IntersectionObserver?: IntersectionObserverCtor })
    .IntersectionObserver;
  if (!observerCtor) throw new Error('virtualisation requires IntersectionObserver');
  const observer = new observerCtor(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) mountUnit(entry.target as HTMLElement);
        else unmountUnit(entry.target as HTMLElement);
      }
    },
    // Two viewports of lead time: a fast scroll should land on mounted HTML.
    { rootMargin: '2000px 0px' },
  );

  for (const slot of slots) observer.observe(slot);
  // The first viewport's blocks must be live immediately: the observer fires
  // asynchronously, and the caller's render must not flash empty content.
  for (const slot of slots.slice(0, firstWindow(units))) mountUnit(slot);

  return {
    fullHtml: units.join(''),
    destroy() {
      observer.disconnect();
    },
  };
}

/**
 * How many leading units to mount eagerly: enough to fill a few viewports,
 * bounded both by bytes (100 KB of HTML) and by fraction (a quarter of the
 * document) so the mounted window stays bounded on any virtualised document —
 * a 13 KB document and a 1 MB one mount the same small first window.
 */
function firstWindow(units: string[]): number {
  let bytes = 0;
  let count = 0;
  for (const unit of units) {
    bytes += unit.length;
    count += 1;
    if (bytes > 100_000) break;
  }
  const byFraction = Math.max(1, Math.ceil(units.length / 4));
  return Math.max(1, Math.min(count, byFraction));
}

export function shouldVirtualise(totalBytes: number, threshold: number = VIRTUALISE_THRESHOLD_BYTES): boolean {
  return totalBytes > threshold;
}

export function intersectionObserverAvailable(): boolean {
  return typeof globalThis.IntersectionObserver === 'function';
}
