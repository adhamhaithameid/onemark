/** Small DOM helpers shared by the shell parts. */
import { icon, type IconName } from './icons.js';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

/** A button with an icon only. The label is its accessible name and tooltip. */
export function iconButton(name: IconName, label: string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  const button = el('button', 'om-icon-button', icon(name));
  button.type = 'button';
  setLabel(button, label);
  button.addEventListener('click', onClick);
  return button;
}

export function setLabel(button: HTMLElement, label: string): void {
  button.title = label;
  button.setAttribute('aria-label', label);
}

export interface Segmented<T extends string> {
  el: HTMLElement;
  set(value: T): void;
}

/** One choice out of a few: Read or Edit, Live or Source or Split. */
export function segmented<T extends string>(
  label: string,
  options: ReadonlyArray<{ value: T; label: string }>,
  onChange: (value: T) => void,
): Segmented<T> {
  const box = el('div', 'om-segmented');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', label);
  const buttons = options.map((option) => {
    const button = el('button', '', option.label);
    button.type = 'button';
    button.dataset['value'] = option.value;
    button.addEventListener('click', () => onChange(option.value));
    return button;
  });
  box.append(...buttons);
  return {
    el: box,
    set(value) {
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset['value'] === value));
    },
  };
}

/** Right click, a long press, or the keyboard's menu key. */
export function onContextMenu(target: HTMLElement, open: (x: number, y: number) => void): void {
  target.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // The keyboard sends 0,0: open at the element instead.
    const box = target.getBoundingClientRect();
    if (e.clientX === 0 && e.clientY === 0) open(box.left + 24, box.bottom);
    else open(e.clientX, e.clientY);
  });
  // iOS has no contextmenu event for a long press.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = (): void => clearTimeout(timer);
  target.addEventListener('touchstart', (e) => {
    const touch = e.touches[0];
    if (!touch) return;
    timer = setTimeout(() => {
      // The finger lifts later; that must not also open the note.
      target.addEventListener('click', (c) => (c.preventDefault(), c.stopImmediatePropagation()), {
        capture: true,
        once: true,
      });
      open(touch.clientX, touch.clientY);
    }, 500);
  }, { passive: true });
  for (const type of ['touchend', 'touchmove', 'touchcancel']) {
    target.addEventListener(type, cancel, { passive: true });
  }
}
