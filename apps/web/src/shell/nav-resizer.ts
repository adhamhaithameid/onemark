/** The edge of the library: drag it, or move it with the arrow keys. */
import { el } from './dom.js';
import { DEFAULT_SETTINGS, navWidth } from './settings.js';

const STEP = 16;

export function createNavResizer(onChange: (width: number, isDone: boolean) => void): { el: HTMLElement; set(width: number): void } {
  const edge = el('div', 'om-nav-edge');
  let width = DEFAULT_SETTINGS.navWidth;
  edge.tabIndex = 0;
  edge.title = 'Drag to change the width. Double-click for the normal width.';
  edge.setAttribute('role', 'separator');
  edge.setAttribute('aria-orientation', 'vertical');
  edge.setAttribute('aria-label', 'Width of the library');
  edge.setAttribute('aria-valuemin', String(navWidth(0)));
  edge.setAttribute('aria-valuemax', String(navWidth(10_000)));

  function set(next: number): void {
    width = navWidth(next);
    edge.setAttribute('aria-valuenow', String(width));
    edge.setAttribute('aria-valuetext', `${width} pixels`);
  }
  function move(next: number, isDone: boolean): void {
    set(next);
    onChange(width, isDone);
  }
  edge.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text is selected on the way
    edge.setPointerCapture?.(e.pointerId);
    const start = width - e.clientX;
    const drag = (event: PointerEvent): void => move(start + event.clientX, false);
    const end = (): void => {
      edge.removeEventListener('pointermove', drag);
      edge.removeEventListener('pointerup', end);
      edge.removeEventListener('pointercancel', end);
      onChange(width, true);
    };
    edge.addEventListener('pointermove', drag);
    edge.addEventListener('pointerup', end);
    edge.addEventListener('pointercancel', end);
  });
  edge.addEventListener('dblclick', () => move(DEFAULT_SETTINGS.navWidth, true));
  edge.addEventListener('keydown', (e) => {
    const next = { ArrowLeft: width - STEP, ArrowRight: width + STEP, Home: 0, End: 10_000 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    move(next, true);
  });
  return { el: edge, set };
}
