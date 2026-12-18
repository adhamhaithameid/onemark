/**
 * Path-segment validation for the storage contract (onemark-g61.8, TM-005).
 *
 * Storage names are external input: OS drops today, sync pulls next
 * (`parsePropfind` in packages/sync decodes the href before the name reaches
 * `put`). Every provider therefore runs names through this one validator
 * before joining them into a path. A file name must be a **single safe
 * path segment**; anything that could escape the storage root, reach a
 * Windows device, or store under a different byte form is refused.
 *
 * Rules (issue onemark-g61.8, verbatim values):
 *
 * | Rule                  | Decision                                        |
 * |-----------------------|-------------------------------------------------|
 * | NFC                   | normalised to NFC before all checks and storage |
 * | empty                 | rejected                                        |
 * | `/`                   | rejected (not a single segment)                 |
 * | `\`                   | rejected (separator on Windows)                 |
 * | `.` and `..`          | rejected                                        |
 * | NUL                   | rejected                                        |
 * | drive letter `^[A-Za-z]:` | rejected                                    |
 * | reserved device names | CON PRN AUX NUL COM0-9 LPT0-9, case-insensitive, also before an extension (`CON.md`, `NUL.txt.md`) |
 * | trailing `.` or space | rejected (Windows silently strips them — the stored name would differ from the caller's name; we fail closed instead of silently renaming) |
 * | length                | at most 255 UTF-8 bytes, measured on the NFC form |
 *
 * The validator is pure: no filesystem access, so it cannot see symlinks.
 * Symlink escapes are the Rust canonicalise-and-verify backstop
 * (`verify_path_in_root` in src-tauri) plus the manual scope checklist in
 * `docs/security/symlink-scope-checklist.md` (TM-006).
 */

const MAX_NAME_BYTES = 255;

/**
 * Windows reserved device names (onemark-g61.8: COM1-9, LPT1-9; onemark-72w:
 * COM0/LPT0 — Windows 11 reserves the zero suffixes as well).
 */
const RESERVED_DEVICE_NAMES: ReadonlySet<string> = new Set([
  'con', 'prn', 'aux', 'nul',
  'com0', 'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt0', 'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/**
 * Validates a file name as a single safe path segment and returns its
 * NFC-normalised form (the form every provider must store). Throws with a
 * rule-specific message when the name is refused.
 */
export function assertSafeFileName(input: string): string {
  const name = input.normalize('NFC');

  if (name === '') throw new Error('file name must not be empty');
  if (name.includes('\0')) throw new Error('file name must not contain NUL');
  if (name.includes('/')) throw new Error(`file name must be a single path segment (no "/"): ${JSON.stringify(name)}`);
  if (/^[A-Za-z]:/.test(name)) throw new Error(`file name must not start with a drive letter: ${JSON.stringify(name)}`);
  if (name.includes('\\')) throw new Error(`file name must not contain "\\": ${JSON.stringify(name)}`);
  if (name === '.' || name === '..') throw new Error('file name must not be "." or ".."');

  const dot = name.indexOf('.');
  const base = dot === -1 ? name : name.slice(0, dot);
  if (RESERVED_DEVICE_NAMES.has(base.toLowerCase())) {
    throw new Error(`file name uses a Windows reserved device name: ${JSON.stringify(name)}`);
  }

  if (name.endsWith('.') || name.endsWith(' ')) {
    throw new Error(`file name must not end with "." or " ": ${JSON.stringify(name)}`);
  }

  const bytes = utf8Bytes(name);
  if (bytes > MAX_NAME_BYTES) {
    throw new Error(`file name is longer than ${MAX_NAME_BYTES} bytes (${bytes})`);
  }

  return name;
}
