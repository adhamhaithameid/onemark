import { assertSafeFileName } from './validate.js';

/**
 * Path plumbing for the v2 tree surface (onemark-g61.1).
 *
 * Tree paths are slash-separated sequences of safe segments, relative to the
 * provider root. Validation happens HERE, once, before any provider sees the
 * value: every segment goes through `assertSafeFileName` (onemark-g61.8), so
 * traversal, absolute paths, backslashes, and NUL cannot reach storage. Each
 * segment comes back NFC-normalised — providers store what this returns.
 */
export interface ParsedPath {
  /** Validated, NFC-normalised segments. `[]` is the root. */
  readonly segments: readonly string[];
  /** The NFC-normalised slash form (empty string for the root). */
  readonly normalized: string;
}

export function parseTreePath(input: string, what = 'path'): ParsedPath {
  if (typeof input !== 'string') throw new Error(`${what} must be a string`);
  if (input === '') return { segments: [], normalized: '' };
  const segments = input.split('/').map((segment) => assertSafeFileName(segment));
  // split('') yields one empty segment; split on a trailing slash does too —
  // assertSafeFileName already refuses the empty segment, so both fail closed.
  return { segments, normalized: segments.join('/') };
}

export function joinSegments(parent: readonly string[], name: string): string {
  return [...parent, name].join('/');
}

/** True when `path` is `ancestor` itself or lives underneath it. */
export function isSelfOrDescendant(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(ancestor + '/');
}

/** The parent's segments (last dropped). The root's parent is the root. */
export function parentSegments(segments: readonly string[]): string[] {
  return segments.slice(0, -1);
}

/** The last segment, or '' for the root. */
export function lastSegment(segments: readonly string[]): string {
  return segments[segments.length - 1] ?? '';
}
