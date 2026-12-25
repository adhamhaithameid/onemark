// @vitest-environment jsdom
import { expect, it } from 'vitest';

import { createPreviewPlaces, pairLines } from '../src/workspace/place.js';

function pairs(source: string, html: string): Array<[number, string]> {
  const page = document.createElement('div');
  page.innerHTML = html;
  return pairLines(source, page).map(({ line, element }) => [line, element.localName]);
}

it('pairs each block with its line, also when words repeat', () => {
  const source = '# Plan\n\nThe [first day](https://a.example/x) of **two**.\n\n- one more\n- one more\n\n| A | B |\n| - | - |\n| x1 | y2 |\n\n## Plan\n\nLast words\nin two lines';
  const html =
    '<h1>Plan</h1><p>The <a>first day</a> of <b>two</b>.</p><ul><li>one more</li><li>one more</li></ul><table><tr><th>A</th><th>B</th></tr><tr><td>x1</td><td>y2</td></tr></table><h2>Plan</h2><p>Last words<br>in two lines</p>';
  expect(pairs(source, html)).toEqual([[1, 'h1'], [3, 'p'], [5, 'li'], [6, 'li'], [8, 'tr'], [10, 'tr'], [12, 'h2'], [14, 'p']]);
});

it('leaves out a block that is not in the text, and goes on after it', () => {
  expect(pairs('One line\n\nThree words here', '<p>One line</p><p>Something that a plugin drew</p><p>Three words here</p>')).toEqual([[1, 'p'], [3, 'p']]);
});

it('gives the line for a height, and the height for a line', () => {
  const pane = document.createElement('div');
  pane.innerHTML = '<h1>Top line</h1><p>Middle line</p><p>Lower line</p>';
  document.body.append(pane);
  const heights = [0, 100, 300];
  const rect = (top: number) => ({ top }) as DOMRect;
  pane.getBoundingClientRect = () => rect(50);
  [...pane.children].forEach((block, i) => (block.getBoundingClientRect = () => rect(50 + (heights[i] as number) - pane.scrollTop)));
  Object.defineProperty(pane, 'scrollHeight', { value: 500 });
  const places = createPreviewPlaces(pane, () => 'Top line\n\nMiddle line\n\nLower line');
  pane.scrollTop = 200;
  expect(places.top()).toEqual({ line: 4, y: 50 });
  expect(places.heightOf(3)).toBe(-50);
  places.show({ line: 5, y: 150 });
  expect(pane.scrollTop).toBe(200);
});
