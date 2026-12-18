// Touch UX (onemark-4mr.8): swipe classifier math + the GFM insert seam the
// bottom formatting bar drives.

import { describe, expect, it } from 'vitest';

import { classifySwipe } from '../../src/shell/touch.js';

const touch = (x: number, y: number) => ({ x, y });

describe('swipe drawer classifier (onemark-4mr.8)', () => {
  it('opens on a rightward swipe from the left edge while closed', () => {
    expect(classifySwipe(touch(10, 300), touch(120, 310), false)).toBe('open-drawer');
  });

  it('ignores rightward swipes from mid-screen while closed', () => {
    expect(classifySwipe(touch(200, 300), touch(320, 300), false)).toBeNull();
  });

  it('closes on a leftward swipe inside the open drawer', () => {
    expect(classifySwipe(touch(180, 300), touch(40, 290), true)).toBe('close-drawer');
  });

  it('ignores short, vertical, or diagonal gestures', () => {
    expect(classifySwipe(touch(10, 300), touch(40, 300), false)).toBeNull(); // too short
    expect(classifySwipe(touch(10, 300), touch(14, 420), false)).toBeNull(); // vertical
    expect(classifySwipe(touch(10, 300), touch(120, 400), false)).toBeNull(); // diagonal
  });

  it('never opens a drawer that is already open', () => {
    expect(classifySwipe(touch(10, 300), touch(140, 300), true)).toBeNull();
  });
});
