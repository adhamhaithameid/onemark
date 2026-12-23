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
  { id: 'open-folder', label: 'Open Folder…' },
  { id: 'quick-open', label: 'Quick Open…' },
  { id: 'save', label: 'Save' },
  { id: 'toggle-edit', label: 'Switch Read and Edit' },
  { id: 'toggle-sidebar', label: 'Toggle Sidebar' },
  { id: 'search', label: 'Search Notes' },
  { id: 'graph', label: 'Graph' },
  { id: 'commands', label: 'Command Palette…' },
  { id: 'toggle-theme', label: 'Change Theme' },
  { id: 'settings', label: 'Settings…' },
  { id: 'bold', label: 'Bold' },
  { id: 'italic', label: 'Italic' },
  { id: 'code', label: 'Code' },
  { id: 'heading', label: 'Heading' },
  { id: 'list', label: 'List' },
  { id: 'quote', label: 'Quote' },
];

/** Binding table: modifiers per command. `mod` = Cmd on macOS, Ctrl elsewhere. */
interface Binding {
  key: string;
  mod: true;
  shift?: boolean;
  alt?: boolean;
  /** `KeyboardEvent.code`, for keys that a modifier rewrites. */
  code?: string;
}

const BINDINGS: Readonly<Record<string, Binding>> = {
  'new-tab': { key: 'n', mod: true },
  'open-folder': { key: 'o', mod: true },
  save: { key: 's', mod: true },
  'toggle-theme': { key: 'd', mod: true, shift: true },
  'toggle-edit': { key: 'e', mod: true, shift: true },
  'toggle-sidebar': { key: '\\', mod: true },
  search: { key: 'f', mod: true, shift: true },
  graph: { key: 'g', mod: true, shift: true },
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
};

export function detectPlatform(): Platform {
  if (typeof navigator === 'undefined') return 'other';
  return /mac/i.test(navigator.platform ?? navigator.userAgent) ? 'mac' : 'other';
}

function binding(id: string): Binding {
  const binding = BINDINGS[id];
  if (!binding) throw new Error(`unknown shortcut command: ${id}`);
  return binding;
}

/** Display string for menus and tooltips: `⌘S` on macOS, `Ctrl+S` elsewhere. */
export function acceleratorFor(id: string, platform: Platform): string {
  const b = binding(id);
  const parts: string[] = [];
  if (platform === 'mac') {
    if (b.shift) parts.push(MAC_SYMBOLS['shift']!);
    if (b.alt) parts.push(MAC_SYMBOLS['alt']!);
    parts.push(MAC_SYMBOLS['mod']!);
    return `${parts.join('')}${b.key.toUpperCase()}`;
  }
  if (b.mod) parts.push('Ctrl');
  if (b.shift) parts.push('Shift');
  if (b.alt) parts.push('Alt');
  return `${parts.join('+')}+${b.key.toUpperCase()}`;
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
  const b = binding(id);
  const sameKey = event.key.toLowerCase() === b.key || (b.code !== undefined && event.code === b.code);
  if (!sameKey) return false;
  const modPressed = platform === 'mac' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!modPressed) return false;
  // Shift and alt are pinned: a binding without them never matches an event
  // that carries them (⌘P and ⇧⌘P are different commands).
  if (event.shiftKey !== (b.shift ?? false)) return false;
  if ((event.altKey ?? false) !== (b.alt ?? false)) return false;
  return true;
}
