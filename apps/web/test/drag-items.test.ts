/** @vitest-environment jsdom */
/** Where a dragged item lands. jsdom has no layout: a line is 20 px, a letter 10 px. */
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { codeFolding, ensureSyntaxTree, foldEffect } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { liveMarkdownExtension } from '../src/live-view/extensions.js';
import { liveView } from '../src/live-view/liveView.js';

let view: EditorView;
function make(doc: string, readOnly = false): void {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [
        markdown({ base: markdownLanguage, extensions: liveMarkdownExtension }),
        codeFolding(),
        EditorState.readOnly.of(readOnly),
        liveView(),
      ],
    }),
  });
  ensureSyntaxTree(view.state, doc.length, 5000);
  const place = (position: number) => {
    const line = view.state.doc.lineAt(position);
    const left = (position - line.from) * 10;
    return { left, right: left, top: (line.number - 1) * 20, bottom: line.number * 20 };
  };
  vi.spyOn(view, 'documentTop', 'get').mockReturnValue(0);
  vi.spyOn(view, 'coordsAtPos').mockImplementation(place);
  vi.spyOn(view, 'posAtCoords').mockImplementation((({ x, y }: { x: number; y: number }) =>
    view.state.doc.line(Math.floor(y / 20) + 1).from + Math.round(x / 10)) as never);
  vi.spyOn(view, 'lineBlockAtHeight').mockImplementation(((height: number) => {
    const line = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, Math.floor(height / 20) + 1)));
    return { from: line.from, to: line.to, top: (line.number - 1) * 20, bottom: line.number * 20 };
  }) as never);
}
const text = (): string => view.state.doc.toString();
const pointer = (type: string, target: EventTarget, x: number, y: number, pointerType = 'mouse'): void =>
  void target.dispatchEvent(
    new PointerEvent(type, { clientX: x, clientY: y, pointerType, pointerId: 1, isPrimary: true, bubbles: true, cancelable: true }),
  );
const line = (): HTMLElement | null => document.querySelector('.om-drop-line');
const bullet = (n: number): HTMLElement => view.dom.querySelectorAll<HTMLElement>('.ol-bullet')[n]!;
const BEFORE = 2;
const AFTER = 18;
/** Drags with the mouse to a side of the line with this number, from 1. */
function drag(from: Element, to: number, side: number, x = 100): void {
  pointer('pointerdown', from, 0, 0);
  pointer('pointermove', window, x, (to - 1) * 20 + side);
  pointer('pointerup', window, x, (to - 1) * 20 + side);
}

afterEach(() => {
  view.destroy();
  vi.useRealTimers();
});

describe('dragging a list item', () => {
  it('lands before, after, in and out of other items', () => {
    make('- a\n- b\n  - kid\n- c\n\nend');
    drag(bullet(0), 4, AFTER);
    expect(text()).toBe('- b\n  - kid\n- c\n- a\n\nend');
    drag(bullet(3), 1, BEFORE);
    expect(text()).toBe('- a\n- b\n  - kid\n- c\n\nend');
    drag(bullet(0), 2, AFTER); // under a parent is its first sub-item
    expect(text()).toBe('- b\n  - a\n  - kid\n- c\n\nend');
    drag(bullet(3), 3, AFTER, 25);
    expect(text()).toBe('- b\n  - a\n  - kid\n  - c\n\nend');
    drag(bullet(1), 4, AFTER, 5); // left of the marker is one level up
    expect(text()).toBe('- b\n  - kid\n  - c\n- a\n\nend');
  });
  it('goes past sub-items that are folded', () => {
    make('- a\n- b\n  - kid\n\nend');
    view.dispatch({ effects: foldEffect.of({ from: 7, to: 15 }) });
    drag(bullet(0), 2, AFTER);
    expect(text()).toBe('- b\n  - kid\n- a\n\nend');
  });
  it('takes a number, but no other text', () => {
    make('1. a\n2. b\n\nend');
    const row = view.dom.querySelector('.cm-line')!;
    drag(row, 2, AFTER);
    expect(text()).toBe('1. b\n2. a\n\nend');
    pointer('pointerdown', row, 40, 5);
    pointer('pointermove', window, 40, 38);
    expect(line()).toBeNull();
    pointer('pointerup', window, 40, 38);
  });
  it('shows no line where the item cannot go, and does nothing there', () => {
    make('- a\n- b\n\nend');
    pointer('pointerdown', bullet(0), 0, 0);
    pointer('pointermove', window, 0, 38);
    expect(line()!.hidden).toBe(false);
    pointer('pointermove', window, 0, 70); // on `end`
    expect(line()!.hidden).toBe(true);
    pointer('pointerup', window, 0, 70);
    expect(line()).toBeNull();
    expect(text()).toBe('- a\n- b\n\nend');
  });
  it('stops for Escape, for a change of the text and for a cancelled pointer', () => {
    make('- a\n- b\n\nend');
    const stops = [
      () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      () => view.dispatch({ changes: { from: view.state.doc.length, insert: '!' } }),
      () => pointer('pointercancel', window, 0, 38),
    ];
    for (const stop of stops) {
      pointer('pointerdown', bullet(0), 0, 0);
      pointer('pointermove', window, 0, 38);
      expect(line()).not.toBeNull();
      stop();
      expect(line()).toBeNull();
      pointer('pointerup', window, 0, 38);
    }
    expect(text()).toBe('- a\n- b\n\nend!');
  });
  it('is a click without movement: the cursor goes to the item', () => {
    make('- a\n- b\n\nend');
    pointer('pointerdown', bullet(1), 0, 30);
    pointer('pointerup', bullet(1), 0, 30);
    expect(text()).toBe('- a\n- b\n\nend');
    expect(view.state.selection.main.head).toBe(4);
  });
  it('waits for a finger to hold', () => {
    vi.useFakeTimers();
    make('- a\n- b\n\nend');
    const move = (hold: number): Event => {
      pointer('pointerdown', bullet(0), 0, 0, 'touch');
      vi.advanceTimersByTime(hold);
      const scroll = new Event('touchmove', { bubbles: true, cancelable: true });
      view.contentDOM.dispatchEvent(scroll);
      pointer('pointermove', window, 0, 38, 'touch');
      pointer('pointerup', window, 0, 38, 'touch');
      return scroll;
    };
    expect(move(100).defaultPrevented).toBe(false); // the page scrolls
    expect(text()).toBe('- a\n- b\n\nend');
    expect(move(400).defaultPrevented).toBe(true);
    expect(text()).toBe('- b\n- a\n\nend');
  });
  it('leaves a protected note alone', () => {
    make('- a\n- b\n\nend', true);
    drag(bullet(0), 2, AFTER);
    expect(text()).toBe('- a\n- b\n\nend');
  });
});
