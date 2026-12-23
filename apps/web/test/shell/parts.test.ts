// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NoteRow } from '../../src/note-index.js';
import { createNoteList, noteDate } from '../../src/shell/note-list.js';
import { openMenu, toast } from '../../src/shell/overlays.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});
const key = (target: Element, name: string): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
const focused = (): string => document.activeElement?.textContent ?? '';

describe('the menu', () => {
  const open = () => {
    const ran = vi.fn();
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    openMenu({ x: 0, y: 0 }, [
      { label: 'One', run: () => ran('one') },
      '-',
      { label: 'Two', checked: true, run: () => ran('two') },
    ]);
    return { ran, opener, menu: document.querySelector('.om-menu')! };
  };

  it('moves with the arrows, around both ends', () => {
    const { menu } = open();
    expect(focused()).toBe('One');
    key(menu, 'ArrowDown');
    expect(focused()).toBe('Two');
    key(menu, 'ArrowDown');
    expect(focused()).toBe('One');
    key(menu, 'ArrowUp');
    expect(focused()).toBe('Two');
    key(menu, 'Home');
    expect(focused()).toBe('One');
    key(menu, 'End');
    expect(focused()).toBe('Two');
    key(menu, 'x');
    expect(focused()).toBe('Two');
  });

  it('closes on Escape and gives the focus back', () => {
    const { menu, opener, ran } = open();
    key(menu, 'Escape');
    expect(document.querySelector('.om-menu')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(ran).not.toHaveBeenCalled();
  });

  it('closes on a click outside, and only one menu is open', () => {
    open();
    open();
    expect(document.querySelectorAll('.om-menu')).toHaveLength(1);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(document.querySelector('.om-menu')).toBeNull();
  });

  it('runs the item and says which one is chosen', () => {
    const { ran } = open();
    const two = document.querySelector<HTMLElement>('[role="menuitemradio"]')!;
    expect(two.getAttribute('aria-checked')).toBe('true');
    two.click();
    expect(ran).toHaveBeenCalledExactlyOnceWith('two');
  });
});

describe('the toast', () => {
  it('replaces the last one, and leaves later when it has a way back', () => {
    vi.useFakeTimers();
    toast('Saved');
    toast('Deleted', { label: 'Undo', run: () => {} });
    expect(document.querySelectorAll('.om-toast')).toHaveLength(1);
    vi.advanceTimersByTime(5000);
    expect(document.querySelector('.om-toast')).not.toBeNull();
    vi.advanceTimersByTime(4000);
    expect(document.querySelector('.om-toast')).toBeNull();
  });
});

describe('the note list', () => {
  const row = (n: number): NoteRow => ({
    path: `n${n}.md`, title: `Note ${n}`, snippet: '', tags: [], modifiedAt: n, tasksDone: 0, tasksTotal: 0, words: 0,
  });
  const make = (count: number) => {
    const hooks = { onOpen: vi.fn(), onMenu: vi.fn(), onSearch: vi.fn(), onNew: vi.fn(), onSort: vi.fn(), onShowNavigation: vi.fn() };
    const list = createNoteList(hooks);
    document.body.append(list.el);
    list.render({ title: 'All', rows: Array.from({ length: count }, (_, i) => row(i)), pinned: new Set(['n0.md']), current: 'n1.md', empty: 'None' });
    return { hooks, list, input: list.el.querySelector('input')! };
  };

  it('goes from the search to the rows and back with the arrows', () => {
    const { list, input, hooks } = make(3);
    input.focus();
    key(input, 'ArrowDown');
    expect(document.activeElement?.getAttribute('data-path')).toBe('n0.md');
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement?.getAttribute('data-path')).toBe('n1.md');
    key(document.activeElement!, 'ArrowUp');
    key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement).toBe(input);
    key(input, 'Enter');
    expect(hooks.onOpen).toHaveBeenCalledWith('n0.md');
    input.value = 'x';
    key(list.el, 'Escape');
    expect(input.value).toBe('');
    expect(hooks.onSearch).toHaveBeenCalledWith('');
  });

  it('draws a page of a long list, and marks the open and the pinned note', () => {
    const { list } = make(5000);
    expect(list.el.querySelectorAll('.om-row')).toHaveLength(60);
    expect(list.el.querySelector('[aria-current]')?.getAttribute('data-path')).toBe('n1.md');
    expect(list.el.querySelector('[data-path="n0.md"]')?.getAttribute('aria-description')).toBe('Pinned');
    list.setCurrent('n2.md');
    expect(list.el.querySelector('[aria-current]')?.getAttribute('data-path')).toBe('n2.md');
  });

  it('writes dates as people do', () => {
    const now = new Date(2026, 11, 23, 15).getTime();
    const day = 86_400_000;
    expect(noteDate(now - 3_600_000, now)).toMatch(/\d/);
    expect(noteDate(now - day, now)).toBe('Yesterday');
    expect(noteDate(now - 3 * day, now)).toMatch(/day$/i);
    expect(noteDate(now - 300 * day, now)).toContain('2026');
  });
});
