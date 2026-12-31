/**
 * Menus, dialogs and toasts. The browser's own `confirm` and `prompt` do
 * nothing in a macOS webview, so the app brings its own on every platform.
 * Dialogs use `<dialog>`: focus trap, Escape and the backdrop are native.
 */
import { el } from './dom.js';
import { icon, type IconName } from './icons.js';

/**
 * Puts a menu or a message above everything. A modal dialog makes the rest of
 * the page dead, so the box goes into the dialog that is open; as a popover it
 * is not cut off by it.
 */
function showOnTop(box: HTMLElement): void {
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  (dialog ?? document.body).append(box);
  if (!dialog || typeof box.showPopover !== 'function') return;
  box.popover = 'manual';
  box.showPopover();
}

// ── Menu ────────────────────────────────────────────────────────────────

export interface MenuItem {
  label: string;
  icon?: IconName;
  /** Shows a check mark; the item is one choice of a group. */
  checked?: boolean;
  danger?: boolean;
  run(): void;
}

let closeOpenMenu: (() => void) | undefined;

/** Opens a menu at a point, or below an element. `'-'` is a separator. */
export function openMenu(at: { x: number; y: number } | HTMLElement, items: ReadonlyArray<MenuItem | '-'>): void {
  closeOpenMenu?.();
  const opener = document.activeElement;
  const menu = el('div', 'om-menu');
  menu.setAttribute('role', 'menu');
  for (const item of items) {
    if (item === '-') {
      menu.append(el('hr'));
      continue;
    }
    const button = el('button', item.danger ? 'om-menu-item om-danger' : 'om-menu-item');
    button.type = 'button';
    button.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemradio');
    if (item.checked !== undefined) button.setAttribute('aria-checked', String(item.checked));
    if (item.icon) button.append(icon(item.icon));
    button.append(el('span', '', item.label));
    button.addEventListener('click', () => {
      close();
      item.run();
    });
    menu.append(button);
  }
  showOnTop(menu);

  const box = at instanceof HTMLElement ? at.getBoundingClientRect() : undefined;
  const x = box ? box.right - menu.offsetWidth : (at as { x: number }).x;
  const y = box ? box.bottom + 4 : (at as { y: number }).y;
  const left = Math.max(8, Math.min(box && x < 8 ? box.left : x, innerWidth - menu.offsetWidth - 8));
  const top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  // The menu grows from the point that opened it.
  menu.style.transformOrigin = box ? 'top right' : 'top left';

  const buttons = [...menu.querySelectorAll('button')];
  buttons[0]?.focus({ preventScroll: true });
  const move = (step: number): void => {
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  };
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Home') buttons[0]?.focus();
    else if (e.key === 'End') buttons.at(-1)?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  const outside = (e: Event): void => {
    if (!menu.contains(e.target as Node)) close();
  };
  function close(): void {
    closeOpenMenu = undefined;
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('resize', close);
    menu.remove();
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', close);
  closeOpenMenu = close;
}

// ── Dialogs ─────────────────────────────────────────────────────────────

/** Shows a dialog; resolves when it closes. */
export function showDialog(content: HTMLElement, className = ''): { dialog: HTMLDialogElement; closed: Promise<string> } {
  const dialog = el('dialog', `om-dialog ${className}`.trim(), content);
  document.body.append(dialog);
  // A click on the backdrop hits the dialog element itself.
  dialog.addEventListener('pointerdown', (e) => {
    if (e.target === dialog) dialog.close();
  });
  const closed = new Promise<string>((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue);
    });
  });
  dialog.showModal();
  return { dialog, closed };
}

function form(title: string, detail: string, action: string, danger: boolean, field?: HTMLElement): HTMLFormElement {
  const cancel = el('button', 'om-button', 'Cancel');
  cancel.type = 'submit';
  cancel.formNoValidate = true;
  const ok = el('button', danger ? 'om-button om-button--danger' : 'om-button om-button--primary', action);
  ok.type = 'submit';
  ok.value = 'ok';
  const heading = el('h2', '', title);
  const node = el('form', 'om-dialog-form', heading);
  node.method = 'dialog';
  if (detail) node.append(el('p', '', detail));
  if (field) node.append(field);
  node.append(el('div', 'om-dialog-actions', cancel, ok));
  return node;
}

export async function confirmDialog(options: {
  title: string;
  detail?: string;
  action: string;
  danger?: boolean;
}): Promise<boolean> {
  const node = form(options.title, options.detail ?? '', options.action, options.danger ?? false);
  const { closed } = showDialog(node);
  node.querySelector<HTMLButtonElement>('button[value="ok"]')?.focus();
  return (await closed) === 'ok';
}

/** Asks for one of a few things. Null when cancelled. */
export async function chooseDialog<T extends string>(options: {
  title: string;
  options: ReadonlyArray<{ value: T; label: string }>;
}): Promise<T | null> {
  const buttons = options.options.map(({ value, label }) => {
    const button = el('button', 'om-button', label);
    button.type = 'button';
    button.addEventListener('click', () => dialog.close(value));
    return button;
  });
  const cancel = el('button', 'om-button', 'Cancel');
  cancel.type = 'submit';
  const node = el('form', 'om-dialog-form', el('h2', '', options.title), el('div', 'om-choices', ...buttons), el('div', 'om-dialog-actions', cancel));
  node.method = 'dialog';
  const { dialog, closed } = showDialog(node);
  buttons[0]?.focus();
  const answer = await closed;
  return options.options.find(({ value }) => value === answer)?.value ?? null;
}

/** Asks for one line of text. Null when cancelled or empty. */
export async function promptDialog(options: {
  title: string;
  label: string;
  value?: string;
  action: string;
  /** An empty text is an answer too: it removes a name. */
  allowEmpty?: boolean;
}): Promise<string | null> {
  const input = el('input', 'om-input');
  input.type = 'text';
  input.required = !options.allowEmpty;
  input.value = options.value ?? '';
  input.setAttribute('aria-label', options.label);
  const node = form(options.title, '', options.action, false, input);
  // Enter in the field must press the action, not Cancel.
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    node.querySelector<HTMLButtonElement>('button[value="ok"]')?.click();
  });
  const { closed } = showDialog(node);
  input.focus();
  // Select the name without its extension.
  input.setSelectionRange(0, input.value.replace(/\.(md|markdown)$/i, '').length);
  const answer = await closed;
  const text = input.value.trim();
  return answer === 'ok' && (text !== '' || options.allowEmpty) ? text : null;
}

// ── Toast ───────────────────────────────────────────────────────────────

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** One short message at the bottom, with an optional way back. */
export function toast(message: string, action?: { label: string; run(): void }, tone: 'info' | 'error' = 'info'): void {
  clearTimeout(toastTimer);
  document.querySelector('.om-toast')?.remove();
  const box = el('div', 'om-toast', el('span', '', message));
  box.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  box.dataset['tone'] = tone;
  if (action) {
    const button = el('button', '', action.label);
    button.type = 'button';
    button.addEventListener('click', () => {
      box.remove();
      action.run();
    });
    box.append(button);
  }
  showOnTop(box);
  toastTimer = setTimeout(() => box.remove(), action ? 8000 : 4000);
}

/** Runs a task and shows its failure in plain words. */
export async function attempt(what: string, task: () => Promise<unknown>): Promise<boolean> {
  try {
    await task();
    return true;
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
    toast(`${what} ${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`, undefined, 'error');
    return false;
  }
}
