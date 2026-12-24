// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addSizeHandle, withWidth } from '../src/live-view/image-size.js';

describe('the width of a picture in the text', () => {
  it.each([
    ['![A cat](cat.png)', '<img src="cat.png" alt="A cat" width="300">'],
    ['![a "b" & c](x.png?a=1 "Title")', '<img src="x.png?a=1" alt="a &quot;b&quot; &amp; c" title="Title" width="300">'],
    ['![a &amp; b](x.png)', '<img src="x.png" alt="a &amp; b" width="300">'],
    ['![\\*](a%20b.png)', '<img src="a%20b.png" alt="*" width="300">'],
    ['![[cat.png]]', '![[cat.png|300]]'],
    ['![[pics/cat.JPG|120x80]]', '![[pics/cat.JPG|300]]'],
    ['<img src="a.png" width="10" height=\'5\' alt="w">', '<img src="a.png" alt="w" width="300">'],
    ['<img height=5 src="a.png" />', '<img src="a.png" width="300" />'],
  ])('%s', (before, after) => {
    expect(withWidth(before, 300)).toBe(after);
    expect(withWidth(after, 300)).toBe(after);
  });

  it.each(['![a](b.png) text', '![[Note]]', '![[a.png|A name]]', '![a](b.png)\n![c](d.png)', '<img src="a"><b>', 'text'])('leaves %s', (text) => {
    expect(withWidth(text, 300)).toBeNull();
  });
});

describe('the handle', () => {
  afterEach(() => document.body.replaceChildren());
  function make(): { handle: HTMLElement; image: HTMLImageElement; onWidth: ReturnType<typeof vi.fn> } {
    const image = document.createElement('img');
    document.body.append(image);
    image.getBoundingClientRect = () => ({ width: 200 }) as DOMRect;
    const onWidth = vi.fn();
    return { handle: addSizeHandle(image, onWidth), image, onWidth };
  }
  const pointer = (type: string, clientX: number): MouseEvent => new MouseEvent(type, { clientX, button: 0, bubbles: true, cancelable: true });

  it('follows the pointer and tells the width once', () => {
    const { handle, image, onWidth } = make();
    handle.dispatchEvent(pointer('pointerdown', 100));
    handle.dispatchEvent(pointer('pointermove', 110));
    handle.dispatchEvent(pointer('pointermove', 125));
    expect(image.style.width).toBe('250px');
    expect(handle.getAttribute('aria-valuenow')).toBe('250');
    expect(onWidth).not.toHaveBeenCalled();
    handle.dispatchEvent(pointer('pointerup', 125));
    expect(onWidth.mock.calls).toEqual([[250]]);
  });

  it('is never smaller than a finger can hold, and a cancelled drag changes nothing', () => {
    const { handle, image, onWidth } = make();
    handle.dispatchEvent(pointer('pointerdown', 100));
    handle.dispatchEvent(pointer('pointermove', -900));
    expect(image.style.width).toBe('32px');
    handle.dispatchEvent(pointer('pointercancel', 0));
    expect(image.style.width).toBe('');
    handle.dispatchEvent(pointer('pointerdown', 100));
    handle.dispatchEvent(pointer('pointerup', 100));
    expect(onWidth).not.toHaveBeenCalled();
  });

  it('listens to the arrow keys', () => {
    const { handle, onWidth } = make();
    for (const key of ['ArrowRight', 'ArrowLeft', 'a']) handle.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    expect(onWidth.mock.calls).toEqual([[220], [180]]);
  });
});
