// Shortcut registry (onemark-4mr.5): one table of commands, platform-correct
// accelerators, and a matcher the shell's keydown handler uses. The Tauri
// native menu (src-tauri) emits the same command ids, so web and desktop
// share one vocabulary.

import { describe, expect, it } from 'vitest';

import {
  MENU_COMMANDS,
  acceleratorFor,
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

  it('rejects unknown command ids', () => {
    expect(() => acceleratorFor('stealth', 'mac')).toThrow();
    expect(() => matchesShortcut({ key: 's', shiftKey: false, metaKey: true, ctrlKey: false }, 'stealth', 'mac')).toThrow();
  });
});
