import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import { itemAt, moveItem, type Drop } from '../src/live-view/list-move.js';

const stateOf = (doc: string, cursor = 0): EditorState =>
  EditorState.create({ doc, selection: { anchor: cursor }, extensions: [markdown({ base: markdownLanguage })] });

/** Moves the item whose text has `what` to a side of the item with `to`. */
function move(doc: string, what: string, side: Drop['side'], to: string): string | null {
  const state = stateOf(doc);
  const start = (text: string) => itemAt(state, doc.indexOf(text))!.from;
  const change = moveItem(state, start(what), { side, item: start(to) });
  return change && state.update(change).state.doc.toString();
}

describe('moving a list item', () => {
  it('goes down and up, at both ends of the note', () => {
    expect(move('- a\n- b\n- c', 'a', 'after', 'c')).toBe('- b\n- c\n- a');
    expect(move('- a\n- b\n- c', 'c', 'before', 'a')).toBe('- c\n- a\n- b');
    expect(move('x\n\n- a\n- b\n- c\n\ny', 'b', 'after', 'c')).toBe('x\n\n- a\n- c\n- b\n\ny');
  });
  it('takes its sub-items and takes the indent of the place', () => {
    expect(move('- a\n  - a1\n    more\n- b\n  - b1', 'a\n', 'after', 'b1')).toBe('- b\n  - b1\n  - a\n    - a1\n      more');
    expect(move('- a\n  - a1\n  - a2\n- b', 'a2', 'after', 'b')).toBe('- a\n  - a1\n- b\n- a2');
    expect(move('- a\n  - a1\n- b', 'a1', 'before', 'a\n')).toBe('- a1\n- a\n- b');
    expect(move('- a\n\t- a1\n\t\t- deep\n- b', 'a1', 'after', 'b')).toBe('- a\n- b\n- a1\n\t- deep');
  });
  it('keeps numbers in order, with the same start', () => {
    expect(move('3. a\n4. b\n5. c', 'a', 'after', 'c')).toBe('3. b\n4. c\n5. a');
    expect(move('1. a\n1. b\n1. c', 'a', 'after', 'c')).toBe('1. b\n1. c\n1. a');
    expect(move('1. a\n2. b\n\nword\n\n- x\n- y', 'a', 'after', 'x')).toBe('1. b\n\nword\n\n- x\n- a\n- y');
    expect(move('1) a\n2) b\n\nword\n\n- x', 'x', 'after', 'a')).toBe('1) a\n2) x\n3) b\n\nword\n');
  });
  it('pushes lines in when the number gets longer', () => {
    const nine = Array.from({ length: 9 }, (_, i) => `${i + 1}. n${i + 1}`).join('\n');
    const moved = move(`${nine}\n\nword\n\n- x\n  - y`, 'x', 'before', 'n1');
    expect(moved).toMatch(/^1\. x\n {3}- y\n2\. n1\n/);
    const child = move(`${nine}\n   - kid\n\nword\n\n- x`, 'x', 'before', 'n1')!;
    expect(child).toContain('10. n9\n    - kid');
  });
  it('keeps the empty lines of a loose list', () => {
    expect(move('- a\n\n- b\n\n- c', 'a', 'after', 'c')).toBe('- b\n\n- c\n\n- a');
    expect(move('- a\n\n- b\n\n- c', 'c', 'before', 'a')).toBe('- c\n\n- a\n\n- b');
  });
  it('keeps tasks and code as they are', () => {
    expect(move('- [x] a\n  ```\n  b\n\n    c\n  ```\n- [ ] d', 'a\n', 'after', 'd')).toBe('- [ ] d\n- [x] a\n  ```\n  b\n\n    c\n  ```');
  });
  it('stays when the place is its own, in itself, or in a quote', () => {
    expect(move('- a\n- b', 'a', 'before', 'b')).toBeNull();
    expect(move('- a\n- b', 'b', 'after', 'a')).toBeNull();
    expect(move('- a\n- b', 'a', 'after', 'a')).toBeNull();
    expect(move('- a\n  - kid', 'a\n', 'after', 'kid')).toBeNull();
    expect(move('- a\n- b\n\n> - q', 'a', 'after', 'q')).toBeNull();
    expect(move('- a\n- b\n\n> - q', 'q', 'after', 'a')).toBeNull();
  });
  it('stays when an item would turn into text', () => {
    // In a bullet list, `9.` right after text is no list for GitHub.
    const doc = '- a\n  1. b\n     - c\n       9. d\n       10. e';
    expect(move(doc, 'b', 'before', 'a')).toBeNull();
  });
  describe('when the parser has read only the start of the note', () => {
    /** Each look at this clock is a second later, so the parser stops at once. */
    function late<T>(run: () => T): T {
      let time = Date.now();
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => (time += 1000));
      try {
        return run();
      } finally {
        clock.mockRestore();
      }
    }
    const kids = Array.from({ length: 1000 }, (_, i) => `  - kid ${i}`).join('\n');
    const make = (): EditorState => late(() => stateOf(`- c\n- a\n${kids}\n- b`));

    it('moves all of the item', () => {
      const state = make();
      expect(syntaxTree(state).length).toBeLessThan(state.doc.length);
      const change = moveItem(state, 4, { side: 'before', item: 0 });
      expect(state.update(change!).state.doc.toString()).toBe(`- a\n${kids}\n- c\n- b`);
    });
    it('stays when the parser needs too long', () => {
      const state = make();
      expect(late(() => moveItem(state, 4, { side: 'before', item: 0 }))).toBeNull();
    });
  });
  it('takes the cursor with it', () => {
    const state = stateOf('- a\n- b\n- c', 3);
    const next = state.update(moveItem(state, 0, { side: 'after', item: 8 })!).state;
    expect(next.selection.main.head).toBe(next.doc.length);
  });

  it('never loses or adds an item, and never breaks one apart', () => {
    // A list inside an item can only start with 1: other numbers are text there.
    const markers = ['-', '*', '1.', '1)'];
    const tree: fc.Arbitrary<{ kids: unknown[]; marker: string; hasMore: boolean }[]> = fc.letrec((tie) => ({
      list: fc.array(
        fc.record({
          marker: fc.constantFrom(...markers),
          hasMore: fc.boolean(),
          kids: fc.oneof({ maxDepth: 3 }, fc.constant([]), tie('list')),
        }),
        { minLength: 1, maxLength: 4 },
      ),
    })).list as never;
    const write = (list: { kids: unknown[]; marker: string; hasMore: boolean }[], indent: string, count: { n: number }): string[] => {
      const { marker } = list[0]!;
      return list.flatMap((item, i) => {
        const mark = /\d/.test(marker) ? `${parseInt(marker, 10) + i}${marker.at(-1)}` : marker;
        const inner = indent + ' '.repeat(mark.length + 1);
        const name = `item${count.n++};`;
        return [`${indent}${mark} ${name}`, ...(item.hasMore ? [`${inner}more-${name}`] : []), ...write_(item.kids, inner, count)];
      });
    };
    const write_ = (kids: unknown[], indent: string, count: { n: number }): string[] => (kids.length > 0 ? write(kids as never, indent, count) : []);
    /** Each item: its own text, and the text of the items in it. */
    const shape = (doc: string) => {
      const state = stateOf(doc);
      const items: { from: number; name: string; own: string; kids: string[] }[] = [];
      ensureSyntaxTree(state, doc.length, 5000)!.iterate({
        enter(node) {
          if (node.name !== 'ListItem') return;
          const text = state.sliceDoc(node.from, node.to);
          const names = [...text.matchAll(/(?<!more-)item\d+;/g)].map(([name]) => name);
          items.push({ from: node.from, name: names[0]!, own: String(text.includes(`more-${names[0]}`)), kids: names.slice(1) });
        },
      });
      return items;
    };
    let moves = 0;
    fc.assert(
      fc.property(tree, fc.nat(), fc.nat(), fc.constantFrom('before' as const, 'after' as const), (list, a, b, side) => {
        const doc = write(list, '', { n: 0 }).join('\n');
        const before = shape(doc);
        const what = before[a % before.length]!;
        const state = stateOf(doc);
        const change = moveItem(state, what.from, { side, item: before[b % before.length]!.from });
        if (!change) return;
        moves++;
        const result = state.update(change).state.doc.toString();
        const after = shape(result);
        expect(after.map((item) => item.name + item.own).sort()).toEqual(before.map((item) => item.name + item.own).sort());
        expect(after.find((item) => item.name === what.name)!.kids).toEqual(what.kids);
      }),
      { numRuns: 500 },
    );
    expect(moves).toBeGreaterThan(100);
  });
});
