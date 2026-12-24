// @vitest-environment jsdom
// Touch UX (onemark-4mr.8): swipe classifier math + the GFM insert seam the
// bottom formatting bar drives.

import { wireColumnSwipe, wirePullDown } from '../../src/shell/touch.js';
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

describe('one finger moves the columns', () => {
  const touch = (type: string, x: number, y: number, at: number, fingers = 1): Event => {
    const event = new Event(type, { bubbles: true });
    const point = { clientX: x, clientY: y };
    Object.defineProperties(event, {
      touches: { value: type === 'touchstart' ? Array(fingers).fill(point) : [] },
      changedTouches: { value: [point] },
      timeStamp: { value: at },
    });
    return event;
  };
  const root = document.createElement('div');
  root.innerHTML = '<p>note</p><div class="om-row">row</div>';
  document.body.append(root);
  let isActive = true;
  const swipes: string[] = [];
  const stop = wireColumnSwipe(root, () => isActive, (swipe) => swipes.push(swipe));
  const drag = (from: Element, x: number, toX: number, { toY = 100, time = 200, fingers = 1, end = 'touchend' } = {}): string | undefined => {
    swipes.length = 0;
    from.dispatchEvent(touch('touchstart', x, 100, 0, fingers));
    from.dispatchEvent(touch(end, toX, toY, time));
    return swipes[0];
  };
  const text = root.querySelector('p')!;

  it('to the left and to the right', () => {
    expect(drag(text, 400, 300)).toBe('left');
    expect(drag(text, 400, 500)).toBe('right');
  });

  it('but not short, slow, steep, from an edge, on a row, with two fingers or on a phone', () => {
    expect(drag(text, 400, 340)).toBeUndefined();
    expect(drag(text, 400, 300, { time: 900 })).toBeUndefined();
    expect(drag(text, 400, 300, { toY: 190 })).toBeUndefined();
    expect(drag(text, 10, 300)).toBeUndefined();
    expect(drag(root.querySelector('.om-row')!, 400, 300)).toBeUndefined();
    expect(drag(text, 400, 300, { fingers: 2 })).toBeUndefined();
    expect(drag(text, 400, 300, { end: 'touchcancel' })).toBeUndefined();
    isActive = false;
    expect(drag(text, 400, 300)).toBeUndefined();
    isActive = true;
    stop();
    expect(drag(text, 400, 300)).toBeUndefined();
  });
});

describe('a finger pulls the search down', () => {
  const root = document.createElement('div');
  let isAtTop = true;
  const seen: number[] = [];
  const release = vi.fn();
  wirePullDown(root, () => isAtTop, (part) => seen.push(part), release);
  const send = (type: string, x: number, y: number, fingers = 1): void => {
    const event = new Event(type);
    Object.defineProperty(event, 'touches', { value: Array(fingers).fill({ clientX: x, clientY: y }) });
    root.dispatchEvent(event);
  };
  const drag = (toX: number, toY: number, end = 'touchend', fingers = 1): number => {
    seen.length = 0;
    release.mockClear();
    send('touchstart', 100, 100);
    send('touchmove', (100 + toX) / 2, (100 + toY) / 2, fingers);
    send('touchmove', toX, toY, fingers);
    send(end, toX, toY, 0);
    return release.mock.calls.length;
  };

  it('shows the way and opens it at the end', () => {
    expect(drag(100, 220)).toBe(1);
    expect(seen).toEqual([0.625, 1, 0]);
  });

  it('but not a short, sideways, upward or cancelled one, with two fingers, or inside a note', () => {
    expect(drag(100, 150)).toBe(0);
    expect(drag(300, 200)).toBe(0);
    expect(drag(100, 0)).toBe(0);
    expect(drag(100, 220, 'touchcancel')).toBe(0);
    expect(drag(100, 220, 'touchend', 2)).toBe(0);
    isAtTop = false;
    expect(drag(100, 220)).toBe(0);
  });
});
