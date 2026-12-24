// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NoteRow } from '../../src/note-index.js';
import { createNoteList, noteDate } from '../../src/shell/note-list.js';
import { openMenu, toast } from '../../src/shell/overlays.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});
const key = (target: Element, name: string, init: KeyboardEventInit = {}): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { ...init, key: name, bubbles: true, cancelable: true }));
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
    const hooks = { onOpen: vi.fn(), onEdit: vi.fn(), onPin: vi.fn(), onDelete: vi.fn(), onMove: vi.fn(), onArchive: vi.fn(), onExport: vi.fn(), onLeave: vi.fn(), onMenu: vi.fn(), onSearch: vi.fn(), onNew: vi.fn(), onSort: vi.fn(), onShowNavigation: vi.fn() };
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

  it('edits, deletes and leaves with the keys of a selected note', () => {
    const { list, hooks } = make(3);
    list.focusRow();
    const row = document.activeElement!;
    expect(row.getAttribute('data-path')).toBe('n1.md'); // the open note
    const press = (init: KeyboardEventInit): boolean =>
      row.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
    expect(press({ key: 'Enter' })).toBe(false); // handled: the click must not open it again
    expect(hooks.onEdit).toHaveBeenCalledWith('n1.md');
    press({ key: 'ArrowLeft' });
    press({ key: 'ArrowRight' });
    expect(hooks.onLeave.mock.calls).toEqual([['library'], ['note']]);
    press({ key: 'Backspace' }); // alone it deletes nothing
    expect(hooks.onDelete).not.toHaveBeenCalled();
    press({ key: 'Backspace', metaKey: true });
    press({ key: 'Delete' });
    expect(hooks.onDelete).toHaveBeenCalledTimes(2);
    expect(press({ key: 'ArrowLeft', metaKey: true })).toBe(true); // a shortcut of the app
  });

  describe('several notes', () => {
    const rowsOf = (list: { el: HTMLElement }): HTMLElement[] => [...list.el.querySelectorAll<HTMLElement>('.om-row')];
    const click = (row: HTMLElement, init: MouseEventInit & { touch?: boolean } = {}): void => {
      const event = new MouseEvent('click', { ...init, bubbles: true, cancelable: true });
      if (init.touch) Object.assign(event, { pointerType: 'touch' });
      row.dispatchEvent(event);
    };
    const picked = (list: { el: HTMLElement }): Array<string | undefined> =>
      rowsOf(list).filter((row) => row.getAttribute('aria-pressed') === 'true').map((row) => row.dataset['path']);
    const press = (list: { el: HTMLElement }, label: string): void =>
      list.el.querySelector<HTMLElement>(`.om-picked-bar [aria-label="${label}"]`)!.click();
    const bar = (list: { el: HTMLElement }): HTMLElement => list.el.querySelector<HTMLElement>('.om-picked-bar')!;

    it('are chosen with Ctrl and Shift, starting at the open note', () => {
      const { list, hooks } = make(6); // n1.md is open
      const rows = rowsOf(list);
      expect(bar(list).hidden).toBe(true);
      expect(rows[0]!.hasAttribute('aria-pressed')).toBe(false);
      click(rows[3]!, { ctrlKey: true });
      expect(picked(list)).toEqual(['n1.md', 'n3.md']);
      click(rows[1]!, { ctrlKey: true });
      expect(picked(list)).toEqual(['n3.md']);
      click(rows[3]!, { ctrlKey: true });
      expect(bar(list).hidden).toBe(true); // nothing is left
      click(rows[4]!, { shiftKey: true });
      expect(picked(list)).toEqual(['n1.md', 'n2.md', 'n3.md', 'n4.md']);
      click(rows[0]!, { shiftKey: true });
      expect(picked(list)).toEqual(['n0.md', 'n1.md']);
      expect(bar(list).textContent).toBe('2 notes');
      expect(hooks.onOpen).not.toHaveBeenCalled();
      click(rows[2]!); // a plain click opens, and ends it
      expect(hooks.onOpen).toHaveBeenCalledWith('n2.md');
      expect(picked(list)).toEqual([]);
    });

    it('are pinned, moved and deleted together', () => {
      const { list, hooks } = make(4); // n0.md is pinned
      const rows = rowsOf(list);
      list.pick('n0.md');
      expect(bar(list).querySelector('button')!.getAttribute('aria-label')).toBe('Unpin');
      list.pick('n2.md');
      expect(bar(list).querySelector('button')!.getAttribute('aria-label')).toBe('Pin');
      press(list, 'Pin');
      expect(hooks.onPin).toHaveBeenCalledWith(['n0.md', 'n2.md']);
      expect(bar(list).hidden).toBe(true);
      list.pick('n1.md');
      press(list, 'Archive');
      expect(hooks.onArchive).toHaveBeenCalledWith(['n1.md']);
      list.pick('n3.md');
      press(list, 'Move to folder');
      expect(hooks.onMove).toHaveBeenCalledWith(['n3.md']);
      rows[1]!.focus();
      key(rows[1]!, 'a', { ctrlKey: true });
      expect(picked(list)).toHaveLength(4);
      key(rows[1]!, 'Delete');
      expect(hooks.onDelete).toHaveBeenCalledWith(['n0.md', 'n1.md', 'n2.md', 'n3.md']);
    });

    it('a note outside the selection is deleted alone', () => {
      const { list, hooks } = make(4);
      list.pick('n2.md');
      rowsOf(list)[3]!.focus();
      key(rowsOf(list)[3]!, 'Delete');
      expect(hooks.onDelete).toHaveBeenCalledWith(['n3.md']);
    });

    it('a tap chooses more after the first one, and Escape or the button ends it', () => {
      const { list, hooks } = make(3);
      list.pick('n0.md');
      click(rowsOf(list)[2]!, { touch: true });
      expect(picked(list)).toEqual(['n0.md', 'n2.md']);
      expect(hooks.onOpen).not.toHaveBeenCalled();
      key(list.el, 'Escape');
      expect(picked(list)).toEqual([]);
      list.pick('n0.md');
      press(list, 'Stop selecting');
      expect(bar(list).hidden).toBe(true);
      click(rowsOf(list)[2]!, { touch: true });
      expect(hooks.onOpen).toHaveBeenCalledWith('n2.md');
    });

    it('forgets a chosen note that leaves the list', () => {
      const { list } = make(3);
      list.pick('n0.md');
      list.pick('n2.md');
      list.render({ title: 'All', rows: [row(0), row(1)], pinned: new Set(), current: undefined, empty: '' });
      expect(picked(list)).toEqual(['n0.md']);
      expect(bar(list).textContent).toBe('1 note');
    });
  });

  describe('a finger on a row', () => {
    const touch = (row: Element, type: string, x: number, y = 0): void => {
      const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
      Object.assign(event, { pointerId: 1, pointerType: 'touch' });
      row.dispatchEvent(event);
    };
    const swipe = (row: Element, to: number, y = 0): void => {
      touch(row, 'pointerdown', 200);
      touch(row, 'pointermove', 200 + to / 2, y / 2);
      touch(row, 'pointermove', 200 + to, y);
      touch(row, 'pointerup', 200 + to, y);
      (row as HTMLElement).click(); // the browser sends one after the finger lifts
    };
    const line = (row: Element): string | undefined => (row.parentElement as HTMLElement).dataset['swipe'];

    it('uncovers Pin and Delete, one row at a time, and does not open the note', () => {
      const { list, hooks } = make(3);
      const [first, second] = [...list.el.querySelectorAll('.om-row')] as [Element, Element];
      expect(list.el.querySelector('.om-row-actions')).toBeNull();
      swipe(first, -100);
      expect(line(first)).toBe('open');
      swipe(second, -100);
      expect([line(first), line(second)]).toEqual([undefined, 'open']);
      const actions = [...second.parentElement!.querySelectorAll<HTMLElement>('.om-row-actions button')];
      expect(actions.map((a) => a.textContent)).toEqual(['Pin', 'Delete']);
      actions[1]!.click();
      expect(hooks.onDelete).toHaveBeenCalledWith(['n1.md']);
      expect(line(second)).toBeUndefined();
      swipe(first, -100);
      expect(first.parentElement!.querySelector('.om-row-actions button')!.textContent).toBe('Unpin');
      expect(hooks.onOpen).not.toHaveBeenCalled();
    });

    it('stays open when the same notes come again, and closes when they change', () => {
      const { list } = make(3);
      const state = { title: 'All', rows: [row(0), row(1), row(2)], pinned: new Set(['n0.md']), empty: 'None' };
      const first = list.el.querySelector('.om-row')!;
      swipe(first, -100);
      list.render({ ...state, current: 'n0.md' });
      expect(first.isConnected && line(first)).toBe('open');
      expect(first.getAttribute('aria-current')).toBe('true');
      list.render({ ...state, current: 'n0.md', pinned: new Set() });
      expect(first.isConnected).toBe(false);
    });

    it('closes with a tap or a swipe back; the next tap opens the note', () => {
      const { list, hooks } = make(1);
      const row = list.el.querySelector<HTMLElement>('.om-row')!;
      swipe(row, -100);
      row.click();
      expect(line(row)).toBeUndefined();
      swipe(row, -100);
      swipe(row, 100);
      expect(line(row)).toBeUndefined();
      expect(hooks.onOpen).not.toHaveBeenCalled();
      row.click();
      expect(hooks.onOpen).toHaveBeenCalledTimes(1);
    });

    it('keeps a sideways swipe from the browser, and leaves it a scroll', () => {
      const { list } = make(1);
      const row = list.el.querySelector('.om-row')!;
      const isTaken = (x: number, y: number): boolean => {
        touch(row, 'pointerdown', 200);
        touch(row, 'pointermove', x, y);
        const move = new Event('touchmove', { cancelable: true, bubbles: true });
        row.dispatchEvent(move);
        touch(row, 'pointerup', x, y);
        return move.defaultPrevented;
      };
      expect(isTaken(203, 80)).toBe(false);
      expect(isTaken(140, 5)).toBe(true);
    });

    it('ignores a short swipe, a scroll, a mouse and a cancelled touch', () => {
      const { list } = make(1);
      const row = list.el.querySelector('.om-row')!;
      swipe(row, -40);
      expect(line(row)).toBeUndefined();
      swipe(row, -90, 200);
      expect(line(row)).toBeUndefined();
      row.dispatchEvent(Object.assign(new MouseEvent('pointerdown', { clientX: 200 }), { pointerType: 'mouse' }));
      touch(row, 'pointermove', 50);
      expect(line(row)).toBeUndefined();
      touch(row, 'pointerdown', 200);
      touch(row, 'pointermove', 60);
      touch(row, 'pointercancel', 60);
      expect(line(row)).toBeUndefined();
    });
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
