// Shortcut registry (onemark-4mr.5): one table of commands, platform-correct
// accelerators, and a matcher the shell's keydown handler uses. The Tauri
// native menu (src-tauri) emits the same command ids, so web and desktop
// share one vocabulary.

import { describe, expect, it } from 'vitest';

import {
  MENU_COMMANDS,
  acceleratorFor,
  commandFor,
  matchesShortcut,
  type Platform,
} from '../../src/shell/shortcuts.js';

describe('shortcut registry (onemark-4mr.5)', () => {
  it('covers the menu commands with unique ids and labels', () => {
    const ids = MENU_COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(MENU_COMMANDS.map((c) => c.label)).size).toBe(MENU_COMMANDS.length);
    for (const id of ['save', 'new-tab', 'quick-open', 'commands', 'bold']) {
      expect(ids).toContain(id);
    }
  });

  it('renders Cmd accelerators on macOS and Ctrl elsewhere', () => {
    expect(acceleratorFor('save', 'mac')).toBe('⌘S');
    expect(acceleratorFor('save', 'other')).toBe('Ctrl+S');
    expect(acceleratorFor('commands', 'mac')).toBe('⇧⌘P');
    expect(acceleratorFor('commands', 'other')).toBe('Ctrl+Shift+P');
  });

  it('matches key events with the platform modifier', () => {
    const mod = (platform: Platform) => (platform === 'mac' ? { metaKey: true, ctrlKey: false } : { metaKey: false, ctrlKey: true });
    expect(matchesShortcut({ key: 's', shiftKey: false, ...mod('mac') }, 'save', 'mac')).toBe(true);
    expect(matchesShortcut({ key: 's', shiftKey: false, ...mod('other') }, 'save', 'other')).toBe(true);
    // The wrong platform modifier never matches.
    expect(matchesShortcut({ key: 's', shiftKey: false, ...mod('other') }, 'save', 'mac')).toBe(false);
  });

  it('requires the shift state where the binding has one', () => {
    expect(matchesShortcut({ key: 'p', shiftKey: true, ctrlKey: true, metaKey: false }, 'commands', 'other')).toBe(true);
    expect(matchesShortcut({ key: 'p', shiftKey: false, ctrlKey: true, metaKey: false }, 'commands', 'other')).toBe(false);
    expect(matchesShortcut({ key: 'p', shiftKey: true, ctrlKey: true, metaKey: false }, 'quick-open', 'other')).toBe(false);
  });

  it('is case-insensitive on the key', () => {
    expect(matchesShortcut({ key: 'S', shiftKey: false, metaKey: true, ctrlKey: false }, 'save', 'mac')).toBe(true);
  });

  it('has the keys for columns and history on both systems', () => {
    expect(['columns-1', 'back', 'go-all'].map((id) => acceleratorFor(id, 'mac'))).toEqual(['⌃1', '⌥⌘←', '⌥⌘1']);
    expect(['columns-1', 'back', 'go-all'].map((id) => acceleratorFor(id, 'other'))).toEqual(['Alt+1', 'Ctrl+Alt+←', 'Ctrl+Alt+1']);
    const key = { key: '1', code: 'Digit1', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false };
    expect(matchesShortcut({ ...key, ctrlKey: true }, 'columns-1', 'mac')).toBe(true);
    expect(matchesShortcut({ ...key, metaKey: true }, 'columns-1', 'mac')).toBe(false);
    expect(matchesShortcut({ ...key, altKey: true }, 'columns-1', 'other')).toBe(true);
    expect(matchesShortcut({ ...key, ctrlKey: true }, 'columns-1', 'other')).toBe(false);
    // Option changes the character on a Mac.
    expect(matchesShortcut({ ...key, key: '¡', metaKey: true, altKey: true }, 'go-all', 'mac')).toBe(true);
  });

  it('gives every command its own key on both systems', () => {
    for (const platform of ['mac', 'other'] as const) {
      const keys = MENU_COMMANDS.map(({ id }) => acceleratorFor(id, platform));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('leaves the characters of AltGr alone outside macOS', () => {
    // French Windows: AltGr and the key of 3 write `#`.
    const altGr = { key: '#', code: 'Digit3', shiftKey: false, metaKey: false, ctrlKey: true, altKey: true };
    expect(MENU_COMMANDS.filter(({ id }) => matchesShortcut(altGr, id, 'other'))).toEqual([]);
    expect(matchesShortcut({ ...altGr, key: '3' }, 'go-tasks', 'other')).toBe(true);
  });

  it('leaves the zoom to a browser, and takes it in the app', () => {
    const press = (key: string) => ({ key, shiftKey: false, metaKey: true, ctrlKey: false });
    expect(['=', '-', '0'].map((key) => commandFor(press(key), 'mac', false))).toEqual(['text-bigger', 'text-smaller', 'text-normal']);
    expect(['=', '-', '0'].map((key) => commandFor(press(key), 'mac', true))).toEqual([undefined, undefined, undefined]);
    expect(commandFor(press('s'), 'mac', true)).toBe('save');
    expect(commandFor(press('j'), 'mac', false)).toBeUndefined();
  });

  it('rejects unknown command ids', () => {
    expect(() => acceleratorFor('stealth', 'mac')).toThrow();
    expect(() => matchesShortcut({ key: 's', shiftKey: false, metaKey: true, ctrlKey: false }, 'stealth', 'mac')).toThrow();
  });
});
