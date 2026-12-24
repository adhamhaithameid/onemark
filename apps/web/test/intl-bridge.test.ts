import { expect, it } from 'vitest';

import { createIntlBridge } from '../src/plugins/intl-bridge.js';

const ask = createIntlBridge();
const call = (...request: unknown[]): unknown => JSON.parse(ask(JSON.stringify(request)));

it('answers the calls of the list', () => {
  expect(call('Collator', 'en', { numeric: true }, 'compare', ['a2', 'a10'])).toBe(-1);
  for (let i = 0; i < 120; i++) expect(call('NumberFormat', 'en', { minimumIntegerDigits: (i % 20) + 1 }, 'format', [1])).toHaveLength((i % 20) + 1 + Math.floor((i % 20) / 3));
});

it.each([
  ['DateTimeFormat', 'constructor'], ['constructor', 'format'], ['__proto__', 'toString'], ['Collator', '__proto__'], ['Locale', 'toString'], ['toString', 'length'],
])('refuses Intl.%s.%s', (name, method) => {
  expect(() => call(name, null, null, method, [])).toThrow('no Intl');
});

it('passes a wrong option on as an error', () => {
  expect(() => call('DateTimeFormat', 'en', { timeZone: 'No/Where' }, 'format', [0])).toThrow(RangeError);
});
