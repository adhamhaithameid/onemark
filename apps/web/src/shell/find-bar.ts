/** Search inside the note in Read. The editor has its own panel, with Replace. */
import { countText, findRanges, type FindPart } from '../find-text.js';
import { el, iconButton } from './dom.js';

export interface FindBar {
  el: HTMLElement;
  open(): void;
  close(): void;
  /** True while the user writes in it. */
  hasFocus(): boolean;
}

const ALL = 'om-find';
const NOW = 'om-find-now';

/** Marks the matches without a change of the page. Old browsers only select the current one. */
function mark(all: Range[], now: Range | undefined): void {
  const registry = (globalThis.CSS as { highlights?: HighlightRegistry } | undefined)?.highlights;
  if (registry) {
    registry.set(ALL, new Highlight(...all));
    const current = new Highlight(...(now ? [now] : []));
    current.priority = 1;
    registry.set(NOW, current);
  } else if (now) {
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(now);
  }
}

export function createFindBar(options: { pane: HTMLElement; parts(): FindPart[]; onClose(): void }): FindBar {
  const { pane, parts, onClose } = options;
  const input = el('input', 'om-input');
  input.type = 'search';
  input.placeholder = 'Find in this note';
  input.setAttribute('aria-label', 'Find in this note');
  input.setAttribute('autocorrect', 'off');
  input.spellcheck = false;
  const state = el('output', 'om-find-state');
  state.setAttribute('role', 'status');
  const bar = el(
    'div', 'om-find', input, state,
    iconButton('up', 'Previous match', () => step(-1)),
    iconButton('down', 'Next match', () => step(1)),
    iconButton('close', 'Close the search', () => close()),
  );
  bar.setAttribute('role', 'search');
  bar.hidden = true;

  /** Matches of each part, and the current one over all parts. */
  let counts: number[] = [];
  let current = 0;
  const total = (): number => counts.reduce((sum, count) => sum + count, 0);
  /** The part of the current match, and its number there. */
  function locate(): { part: number; index: number } | undefined {
    let index = current;
    for (const [part, count] of counts.entries()) {
      if (index < count) return { part, index };
      index -= count;
    }
    return undefined;
  }

  function paint(): Range | undefined {
    const at = locate();
    const all: Range[] = [];
    let now: Range | undefined;
    for (const [i, part] of parts().entries()) {
      const element = part.element();
      if (!element || !counts[i]) continue;
      const ranges = findRanges(element, input.value);
      if (at?.part === i) now = ranges[Math.min(at.index, ranges.length - 1)];
      all.push(...ranges);
    }
    mark(all, now);
    const sum = total();
    state.textContent = input.value.trim() === '' ? '' : sum === 0 ? 'Nothing found' : `${current + 1} of ${sum}`;
    return now;
  }

  function count(): void {
    counts = input.value.trim() === '' ? [] : parts().map((part) => countText(part.element() ?? part.inert(), input.value));
    current = Math.min(current, Math.max(0, total() - 1));
  }

  function show(): void {
    const at = locate();
    if (at) parts()[at.part]?.reveal();
    const now = paint();
    const target = now?.startContainer.parentElement;
    if (!now || !target) return;
    for (let box = target.closest('details'); box; box = box.parentElement?.closest('details') ?? null) box.open = true;
    const place = now.getBoundingClientRect?.() ?? target.getBoundingClientRect();
    const view = pane.getBoundingClientRect();
    if (place.top < view.top + 40 || place.bottom > view.bottom - 40) pane.scrollTop += place.top - view.top - view.height / 3;
    // A long line of code or a wide table scrolls in itself.
    if (place.right > view.right) target.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }

  function step(by: 1 | -1): void {
    const sum = total();
    if (sum === 0) return;
    current = (current + by + sum) % sum;
    show();
  }

  // The note was drawn again, or a part came near the screen.
  let later: ReturnType<typeof setTimeout> | undefined;
  const watcher = new MutationObserver(() => {
    clearTimeout(later);
    later = setTimeout(() => {
      count();
      paint();
    }, 100);
  });

  input.addEventListener('input', () => {
    current = 0;
    count();
    show();
  });
  bar.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && e.target === input) step(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  function close(): void {
    if (bar.hidden) return;
    bar.hidden = true;
    watcher.disconnect();
    clearTimeout(later);
    mark([], undefined);
    onClose();
  }

  return {
    el: bar,
    open() {
      if (bar.hidden) {
        bar.hidden = false;
        watcher.observe(pane, { childList: true, subtree: true });
        count();
        paint();
      }
      input.focus();
      input.select();
    },
    close,
    hasFocus: () => document.activeElement === input,
  };
}
