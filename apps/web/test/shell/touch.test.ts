// @vitest-environment jsdom
// Touch UX (onemark-4mr.8): swipe classifier math + the GFM insert seam the
// bottom formatting bar drives.

import { describe, expect, it, vi } from 'vitest';

import { classifySwipe, classifyTwoFingers, wireTrackpadSwipe, wireTwoFingerSwipe } from '../../src/shell/touch.js';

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

it('opens the panel of the note from the right edge only', () => {
  expect(classifySwipe(touch(385, 300), touch(280, 300), false, 24, 48, 390)).toBe('open-info');
  expect(classifySwipe(touch(300, 300), touch(200, 300), false, 24, 48, 390)).toBeNull();
  expect(classifySwipe(touch(385, 300), touch(280, 300), false)).toBeNull();
});

describe('two fingers', () => {
  const from: [ReturnType<typeof touch>, ReturnType<typeof touch>] = [touch(100, 100), touch(200, 100)];
  const by = (dx: number, dy: number): typeof from => [touch(100 + dx, 100 + dy), touch(200 + dx, 100 + dy)];

  it('knows the four directions', () => {
    expect(classifyTwoFingers(from, by(90, 10))).toBe('right');
    expect(classifyTwoFingers(from, by(-90, 10))).toBe('left');
    expect(classifyTwoFingers(from, by(10, 90))).toBe('down');
    expect(classifyTwoFingers(from, by(10, -90))).toBe('up');
  });

  it('is not a pinch, a small or a diagonal movement', () => {
    expect(classifyTwoFingers(from, [touch(20, 100), touch(280, 100)])).toBeNull();
    expect(classifyTwoFingers(from, by(30, 0))).toBeNull();
    expect(classifyTwoFingers(from, by(80, 80))).toBeNull();
  });

  it('reports once, when the first finger lifts', () => {
    const target = document.createElement('div');
    const onSwipe = vi.fn();
    const stop = wireTwoFingerSwipe(target, onSwipe);
    const send = (type: string, ...points: Array<{ x: number; y: number }>): void => {
      const touches = points.map(({ x, y }) => ({ clientX: x, clientY: y }));
      target.dispatchEvent(Object.assign(new Event(type), { touches }));
    };
    send('touchstart', from[0]);
    send('touchstart', ...from);
    send('touchmove', ...by(90, 0));
    send('touchend', by(90, 0)[0]);
    send('touchend');
    expect(onSwipe.mock.calls).toEqual([['right']]);
    send('touchstart', ...from);
    send('touchmove', ...by(90, 0));
    send('touchcancel');
    send('touchstart', from[0]); // one finger
    send('touchmove', touch(300, 100));
    send('touchend');
    stop();
    send('touchstart', ...from);
    send('touchmove', ...by(90, 0));
    send('touchend');
    expect(onSwipe).toHaveBeenCalledTimes(1);
  });
});

describe('the trackpad', () => {
  const make = () => {
    const root = document.createElement('div');
    const table = root.appendChild(document.createElement('div'));
    const onSwipe = vi.fn();
    const stop = wireTrackpadSwipe(root, onSwipe);
    let now = 1000;
    const wheel = (deltaX: number, deltaY = 0, wait = 10, target: Element = root, ctrlKey = false): void => {
      const event = new WheelEvent('wheel', { deltaX, deltaY, ctrlKey, bubbles: true });
      Object.defineProperty(event, 'timeStamp', { value: (now += wait) });
      target.dispatchEvent(event);
    };
    return { table, onSwipe, wheel, stop };
  };

  it('counts one swipe per gesture, with its momentum', () => {
    const { onSwipe, wheel, stop } = make();
    for (let i = 0; i < 30; i++) wheel(50);
    expect(onSwipe.mock.calls).toEqual([['left']]);
    wheel(-70, 0, 500);
    wheel(-70);
    expect(onSwipe).toHaveBeenLastCalledWith('right');
    stop();
    wheel(500, 0, 500);
    expect(onSwipe).toHaveBeenCalledTimes(2);
  });

  it('leaves scrolling, zooming and wide tables alone', () => {
    const { table, onSwipe, wheel } = make();
    wheel(100, 80);
    wheel(100, 80);
    wheel(500, 0, 500, undefined, true);
    table.style.overflowX = 'auto';
    Object.defineProperties(table, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
    wheel(500, 0, 500, table);
    expect(onSwipe).not.toHaveBeenCalled();
  });
});
