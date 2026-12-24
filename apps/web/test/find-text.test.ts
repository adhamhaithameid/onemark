// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { countText, findRanges } from '../src/find-text.js';
import { createFindBar } from '../src/shell/find-bar.js';

function page(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.append(root);
  return root;
}
const found = (html: string, query: string): string[] => findRanges(page(html), query).map(String);
afterEach(() => document.body.replaceChildren());

describe('text in a drawn note', () => {
  it('goes over marks, not over blocks, and does not look at the case', () => {
    expect(found('<p>Gar<b>den</b> and GARDEN</p>', 'garden')).toEqual(['Garden', 'GARDEN']);
    expect(found('<p>gar</p><p>den</p>', 'garden')).toEqual([]);
    expect(found('<p>one\ntwo  three</p>', 'one two three')).toEqual(['one\ntwo  three']);
  });

  it('takes signs as they are, and finds other scripts', () => {
    expect(found('<p>f(x)* [a-b] 50%</p>', '(x)* [a-b]')).toEqual(['(x)* [a-b]']);
    expect(found('<p>خطة العمل</p>', 'العمل')).toEqual(['العمل']);
    expect(found('<p>text</p>', '  ')).toEqual([]);
  });

  it('starts and ends in the node of the match', () => {
    const [range] = findRanges(page('<p>a<b>word</b>b</p>'), 'word');
    expect([range!.startContainer, range!.endContainer].map((node) => node.parentElement?.localName)).toEqual(['b', 'b']);
  });

  it('does not find what nobody sees', () => {
    expect(countText(page('<math><mi>x</mi><annotation>secret</annotation></math><p hidden>secret</p>'), 'secret')).toBe(0);
  });
});

describe('the bar', () => {
  function bar(html: string) {
    const pane = page(html);
    const far = document.createElement('div');
    far.innerHTML = '<p>word far</p>';
    let isOn = false;
    const reveal = vi.fn(() => {
      isOn = true;
      pane.append(far);
      return far;
    });
    const onClose = vi.fn();
    const near = pane.firstElementChild as HTMLElement;
    const find = createFindBar({
      pane,
      onClose,
      parts: () => [
        { element: () => near, inert: () => near, reveal: () => near },
        { element: () => (isOn ? far : undefined), inert: () => far, reveal },
      ],
    });
    document.body.append(find.el);
    find.open();
    const input = find.el.querySelector('input')!;
    const type = (text: string): void => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
    };
    const key = (name: string, shiftKey = false): void =>
      void input.dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true }));
    return { find, near, type, key, reveal, onClose, said: () => find.el.querySelector('output')!.textContent };
  }

  it('counts, goes around both ends, and brings a far part to the page', () => {
    const { type, key, reveal, said } = bar('<div><details><p>word one, word two</p></details></div>');
    type('word');
    expect(said()).toBe('1 of 3');
    expect(document.querySelector('details')!.open).toBe(true);
    key('Enter');
    expect(reveal).not.toHaveBeenCalled();
    key('Enter');
    expect(said()).toBe('3 of 3');
    expect(reveal).toHaveBeenCalled();
    expect(String(getSelection())).toBe('word'); // jsdom has no highlights
    key('Enter');
    expect(said()).toBe('1 of 3');
    key('Enter', true);
    expect(said()).toBe('3 of 3');
    type('none');
    expect(said()).toBe('Nothing found');
    key('Enter');
    type('');
    expect(said()).toBe('');
  });

  it('counts again when the note changes, and closes with Escape', async () => {
    const { find, near, type, key, said, onClose } = bar('<div><p>word</p></div>');
    expect(find.hasFocus()).toBe(true);
    type('word');
    near.append('word word');
    await vi.waitFor(() => expect(said()).toBe('1 of 4'));
    key('Escape');
    expect(find.el.hidden).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    find.close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
