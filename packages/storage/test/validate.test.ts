import { describe, expect, it } from 'vitest';
import { assertSafeFileName } from '../src/index.js';

/**
 * Direct rule table for the path-segment validator (onemark-g61.8, TM-005).
 * The storage contract (contract.ts) additionally proves every provider
 * enforces the same rules at its `put` boundary.
 */
describe('assertSafeFileName (onemark-g61.8)', () => {
  it('accepts ordinary single-segment names', () => {
    for (const name of ['readme.md', 'README.MD', 'a b c.md', '.hidden.md', 'node.md', 'concordance.md']) {
      expect(assertSafeFileName(name)).toBe(name);
    }
  });

  it('normalises to Unicode NFC before validating and returns it', () => {
    const nfd = 'cafe\u0301.md'; // NFD: e + combining acute
    expect(nfd).not.toBe(nfd.normalize('NFC'));
    expect(assertSafeFileName(nfd)).toBe('caf\u00e9.md');
  });

  it('rejects the hostile-name rule table', () => {
    const hostile: Array<[string, string, string]> = [
      ['empty', '', 'empty'],
      ['dot segment', '.', '"." or ".."'],
      ['dot-dot segment', '..', '"." or ".."'],
      ['traversal', '../escape.md', 'single path segment'],
      ['nested traversal', 'notes/../escape.md', 'single path segment'],
      ['absolute', '/etc/hosts.md', 'single path segment'],
      ['backslash', 'a\\b.md', '\\"'],
      ['backslash traversal', '..\\..\\escape.md', '\\"'],
      ['NUL byte', 'bad\u0000.md', 'NUL'],
      ['drive letter', 'C:notes.md', 'drive letter'],
      ['drive letter absolute', 'C:\\notes.md', 'drive letter'],
      ['reserved device name', 'CON', 'reserved'],
      ['reserved case-insensitive', 'prn', 'reserved'],
      ['reserved with extension', 'CON.md', 'reserved'],
      ['reserved COM with extension', 'com1.markdown', 'reserved'],
      ['reserved LPT with extension', 'LPT9.md', 'reserved'],
      ['reserved COM0 (Windows 11, onemark-72w)', 'COM0.md', 'reserved'],
      ['reserved LPT0 (Windows 11, onemark-72w)', 'lpt0', 'reserved'],
      ['reserved before a double extension', 'NUL.txt.md', 'reserved'],
      ['trailing dot', 'notes.md.', '"." or " "'],
      ['trailing space', 'notes.md ', '"." or " "'],
      ['too long (256 bytes)', 'a'.repeat(253) + '.md', '255 bytes'],
    ];
    for (const [label, name, fragment] of hostile) {
      expect(() => assertSafeFileName(name), label).toThrow(fragment);
    }
  });

  it('rejects a name longer than 255 bytes counting UTF-8 bytes, not chars', () => {
    // 128 two-byte chars = 256 bytes, only 128 code units long.
    expect(() => assertSafeFileName('\u00e9'.repeat(128) + '.md')).toThrow('255 bytes');
    const fits = assertSafeFileName('\u00e9'.repeat(126) + '.md');
    expect(new TextEncoder().encode(fits).length).toBe(255);
  });

  it('accepts a name of exactly 255 bytes', () => {
    const name = 'a'.repeat(252) + '.md';
    expect(new TextEncoder().encode(name).length).toBe(255);
    expect(assertSafeFileName(name)).toBe(name);
  });

  it('keeps names whose prefix merely looks reserved', () => {
    for (const name of ['constant.md', 'COM10.md', 'COM0a.md', 'auxiliary.md', 'nullify.md', 'lpt1notes.md', 'lpt0notes.md']) {
      expect(assertSafeFileName(name)).toBe(name);
    }
  });
});
