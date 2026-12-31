/**
 * Shortcut registry (onemark-4mr.5): one table of command ids shared by the
 * web keydown handler, the command palette, and the Tauri native menu — the
 * Rust menu emits these ids over the `onemark://menu` event, so web and
 * desktop keep one vocabulary.
 */

export type Platform = 'mac' | 'other';

export interface ShortcutCommand {
  id: string;
  label: string;
}

export const MENU_COMMANDS: readonly ShortcutCommand[] = [
  { id: 'new-tab', label: 'New Note' },
  { id: 'quick-note', label: 'Quick Notes' },
  { id: 'daily-note', label: 'Daily Note' },
  { id: 'insert-template', label: 'Insert Template…' },
  { id: 'open-folder', label: 'Open Folder…' },
  { id: 'quick-open', label: 'Quick Open…' },
  { id: 'save', label: 'Save' },
  { id: 'find', label: 'Find in Note' },
  { id: 'toggle-edit', label: 'Switch Read and Edit' },
  { id: 'text-bigger', label: 'Bigger Text' },
  { id: 'text-smaller', label: 'Smaller Text' },
  { id: 'text-normal', label: 'Normal Text Size' },
  { id: 'info', label: 'Contents and Links' },
  { id: 'info-contents', label: 'Go to Contents' },
  { id: 'info-links', label: 'Go to Links to This Note' },
  { id: 'info-details', label: 'Go to Details of This Note' },
  { id: 'read-only', label: 'Protect Note From Changes' },
  { id: 'typewriter', label: 'Typewriter Mode' },
  { id: 'toggle-library', label: 'Show or Hide the Library' },
  { id: 'toggle-list', label: 'Show or Hide the Note List' },
  { id: 'toggle-sidebar', label: 'Show or Hide Both Sidebars' },
  { id: 'columns-1', label: 'Show Note Only' },
  { id: 'columns-2', label: 'Show List and Note' },
  { id: 'columns-3', label: 'Show Library, List and Note' },
  { id: 'back', label: 'Back' },
  { id: 'forward', label: 'Forward' },
  { id: 'go-all', label: 'Go to All Notes' },
  { id: 'go-untagged', label: 'Go to Untagged' },
  { id: 'go-tasks', label: 'Go to To Do' },
  { id: 'go-today', label: 'Go to Today' },
  { id: 'go-pinned', label: 'Go to Pinned' },
  { id: 'go-archive', label: 'Go to Archive' },
  { id: 'go-tag-1', label: 'Go to Tag 1' },
  { id: 'go-tag-2', label: 'Go to Tag 2' },
  { id: 'go-tag-3', label: 'Go to Tag 3' },
  { id: 'go-tag-4', label: 'Go to Tag 4' },
  { id: 'search', label: 'Search Notes' },
  { id: 'graph', label: 'Graph' },
  { id: 'new-canvas', label: 'New Canvas…' },
  { id: 'commands', label: 'Command Palette…' },
  { id: 'toggle-theme', label: 'Change Theme' },
  { id: 'themes', label: 'Themes…' },
  { id: 'dictate', label: 'Voice Typing' },
  { id: 'settings', label: 'Settings…' },
  { id: 'bold', label: 'Bold' },
  { id: 'italic', label: 'Italic' },
  { id: 'code', label: 'Code' },
  { id: 'heading', label: 'Heading' },
  { id: 'list', label: 'List' },
  { id: 'quote', label: 'Quote' },
];

/**
 * Binding table: modifiers per command. `mod` is Cmd on macOS and Ctrl
 * elsewhere. `second` is Control on macOS and Alt elsewhere.
 */
interface Binding {
  key: string;
  mod?: true;
  second?: true;
  shift?: boolean;
  alt?: boolean;
  /** `KeyboardEvent.code`: on a Mac, Option rewrites the character. */
  code?: string;
  /** Another key outside macOS, where the first one means something else. */
  elsewhere?: Binding;
}

const BINDINGS: Readonly<Record<string, Binding>> = {
  'new-tab': { key: 'n', mod: true },
  'quick-note': { key: 'j', mod: true, shift: true },
  'daily-note': { key: 'y', mod: true, alt: true, code: 'KeyY' },
  'insert-template': { key: 'u', mod: true, alt: true, code: 'KeyU' },
  'open-folder': { key: 'o', mod: true },
  save: { key: 's', mod: true },
  find: { key: 'f', mod: true },
  'toggle-theme': { key: 'd', mod: true, shift: true },
  'toggle-edit': { key: 'e', mod: true, shift: true },
  'text-bigger': { key: '=', mod: true },
  'text-smaller': { key: '-', mod: true },
  'text-normal': { key: '0', mod: true },
  info: { key: 'a', mod: true, shift: true },
  'read-only': { key: 'r', mod: true, alt: true, code: 'KeyR' },
  // Ctrl+Alt+T is a table in the editor, and a terminal on Linux.
  typewriter: { key: 't', mod: true, second: true, code: 'KeyT', elsewhere: { key: 'y', mod: true, shift: true } },
  'toggle-sidebar': { key: '\\', mod: true },
  // ⌃⌘S is the sidebar in Apple's apps. Elsewhere Ctrl+Alt+S inserts a line,
  // and Ctrl+Alt+L locks the screen on Linux.
  'toggle-library': { key: 's', mod: true, second: true, code: 'KeyS', elsewhere: { key: 'b', mod: true, alt: true } },
  'toggle-list': { key: 'l', mod: true, second: true, code: 'KeyL', elsewhere: { key: 'i', mod: true, alt: true } },
  // Bear's keys: ^1 to ^3 for the columns, and its iPad keys for the history,
  // because ⌘[ indents in the editor.
  'columns-1': { key: '1', second: true, code: 'Digit1' },
  'columns-2': { key: '2', second: true, code: 'Digit2' },
  'columns-3': { key: '3', second: true, code: 'Digit3' },
  'info-contents': { key: '4', second: true, code: 'Digit4' },
  'info-links': { key: '5', second: true, code: 'Digit5' },
  'info-details': { key: '6', second: true, code: 'Digit6' },
  back: { key: 'arrowleft', mod: true, alt: true },
  forward: { key: 'arrowright', mod: true, alt: true },
  // In the editor, 1 to 6 make a heading.
  'go-all': { key: '1', mod: true, alt: true, code: 'Digit1' },
  'go-untagged': { key: '2', mod: true, alt: true, code: 'Digit2' },
  'go-tasks': { key: '3', mod: true, alt: true, code: 'Digit3' },
  'go-today': { key: '4', mod: true, alt: true, code: 'Digit4' },
  'go-pinned': { key: '5', mod: true, alt: true, code: 'Digit5' },
  'go-archive': { key: '6', mod: true, alt: true, code: 'Digit6' },
  'go-tag-1': { key: '7', mod: true, alt: true, code: 'Digit7' },
  'go-tag-2': { key: '8', mod: true, alt: true, code: 'Digit8' },
  'go-tag-3': { key: '9', mod: true, alt: true, code: 'Digit9' },
  'go-tag-4': { key: '0', mod: true, alt: true, code: 'Digit0' },
  search: { key: 'f', mod: true, shift: true },
  'new-canvas': { key: 'n', mod: true, shift: true, alt: true, code: 'KeyN' },
  graph: { key: 'g', mod: true, shift: true },
  dictate: { key: 'm', mod: true, shift: true },
  settings: { key: ',', mod: true },
  'quick-open': { key: 'p', mod: true },
  commands: { key: 'p', mod: true, shift: true },
  bold: { key: 'b', mod: true },
  italic: { key: 'i', mod: true },
  code: { key: 'e', mod: true },
  // Option changes the character on a Mac, so the key position matches too.
  heading: { key: 'h', mod: true, alt: true, code: 'KeyH' },
  list: { key: 'l', mod: true, shift: true },
  quote: { key: 'k', mod: true, shift: true },
};

const MAC_SYMBOLS: Readonly<Record<string, string>> = {
  mod: '⌘',
  shift: '⇧',
  alt: '⌥',
  control: '⌃',
};

const KEY_NAMES: Readonly<Record<string, string>> = { arrowleft: '←', arrowright: '→' };

export function detectPlatform(): Platform {
  if (typeof navigator === 'undefined') return 'other';
  return /mac/i.test(navigator.platform ?? navigator.userAgent) ? 'mac' : 'other';
}

/** Commands that only the menus and the command palette have. */
const WITHOUT_KEYS: ReadonlySet<string> = new Set(['themes']);

function binding(id: string, platform: Platform): Binding | undefined {
  const found = BINDINGS[id];
  if (!found && WITHOUT_KEYS.has(id)) return undefined;
  if (!found) throw new Error(`unknown shortcut command: ${id}`);
  return (platform === 'other' && found.elsewhere) || found;
}

/** Display string for menus and tooltips: `⌘S` on macOS, `Ctrl+S` elsewhere. Empty without a key. */
export function acceleratorFor(id: string, platform: Platform): string {
  const b = binding(id, platform);
  if (!b) return '';
  const key = KEY_NAMES[b.key] ?? b.key.toUpperCase();
  const parts: string[] = [];
  if (platform === 'mac') {
    if (b.second) parts.push(MAC_SYMBOLS['control']!);
    if (b.shift) parts.push(MAC_SYMBOLS['shift']!);
    if (b.alt) parts.push(MAC_SYMBOLS['alt']!);
    if (b.mod) parts.push(MAC_SYMBOLS['mod']!);
    return `${parts.join('')}${key}`;
  }
  if (b.mod) parts.push('Ctrl');
  if (b.shift) parts.push('Shift');
  if (b.alt || b.second) parts.push('Alt');
  return `${parts.join('+')}+${key}`;
}

export interface KeyEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey?: boolean;
  code?: string;
}

/** True when the event matches the command's binding on the given platform. */
export function matchesShortcut(event: KeyEventLike, id: string, platform: Platform): boolean {
  const b = binding(id, platform);
  if (!b) return false;
  // Only a Mac matches the position. Windows reports AltGr as Ctrl and Alt:
  // on a French keyboard AltGr and 3 write `#`, and that must stay text.
  const samePlace = platform === 'mac' && b.code !== undefined && event.code === b.code;
  const sameKey = event.key.toLowerCase() === b.key || samePlace;
  if (!sameKey) return false;
  // Every modifier is pinned: a binding without one never matches an event
  // that carries it (⌘P and ⇧⌘P are different commands).
  const isMac = platform === 'mac';
  const second = b.second ?? false;
  const wanted = {
    metaKey: isMac && b.mod === true,
    ctrlKey: isMac ? second : b.mod === true,
    shiftKey: b.shift ?? false,
    altKey: (b.alt ?? false) || (!isMac && second),
  };
  return (
    event.metaKey === wanted.metaKey &&
    event.ctrlKey === wanted.ctrlKey &&
    event.shiftKey === wanted.shiftKey &&
    (event.altKey ?? false) === wanted.altKey
  );
}

/** The command of a key press. A browser keeps its own zoom, for the whole page. */
export function commandFor(event: KeyEventLike, platform: Platform, isBrowser: boolean): string | undefined {
  const command = MENU_COMMANDS.find(({ id }) => matchesShortcut(event, id, platform))?.id;
  return isBrowser && command?.startsWith('text-') ? undefined : command;
}
