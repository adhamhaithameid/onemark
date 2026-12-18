/**
 * The search core for the Notes library (onemark-g61.7).
 *
 * Two independent, pure-TypeScript modules:
 *
 * - `QuickOpenIndex` — the filename index for quick open (Cmd+P). It matches
 *   file NAMES, never path text, and ranks exact over prefix over word-
 *   boundary over subsequence hits, with deterministic tie-breaks.
 * - `FullTextSearch` — a token inverted index over document contents,
 *   ranked documents-containing-every-token first, then by term frequency.
 *
 * Both are provider-agnostic reference implementations: callers feed them
 * from `listTree()` and from `WatchBatch` deltas (onemark-g61.5), and the
 * same instances serve web and desktop. The PRD p95 target is 50 ms in a
 * 10000-file workspace; the contract tests measure the QUERY (index build
 * time is bounded by the tree walk, not by search) with a min-of-3 guard
 * against machine noise.
 *
 * The bead names a possible Rust full-text index shared native/WASM as the
 * second stage. This TS core is the reference semantics a Rust port must
 * match; build one only if this core misses the budget on real corpora.
 */

// --- Quick open (filename index) ---

export interface QuickOpenResult {
  path: string;
  /** The last path segment — the name the user matched. */
  name: string;
  /** Lower is better: 0 exact, 10+ prefix, 20+ boundary, 100+ subsequence. */
  score: number;
}

/** Characters that start a word inside a file name. */
const BOUNDARY_CHARS = new Set(['-', '_', '.', ' ', '/']);

export const DEFAULT_SEARCH_LIMIT = 50;

/**
 * Scores a lowercased name against a lowercased query. Returns null when the
 * name does not match. Tiers: exact name 0; name prefix 10 + name length
 * (shorter names win); a hit right after a word boundary 20 + position
 * (earlier wins); in-order subsequence 100 + total gap length.
 */
export function scoreName(name: string, query: string): number | null {
  if (name === query) return 0;
  if (name.startsWith(query)) return 10 + name.length;
  let at = name.indexOf(query);
  while (at > 0) {
    if (BOUNDARY_CHARS.has(name.charAt(at - 1))) return 20 + at;
    at = name.indexOf(query, at + 1);
  }
  // Subsequence: every query character in order; gaps make it worse.
  let matched = 0;
  let previous = -2;
  let gaps = 0;
  for (let i = 0; i < name.length && matched < query.length; i++) {
    if (name.charAt(i) === query.charAt(matched)) {
      if (previous >= 0) gaps += i - previous - 1;
      previous = i;
      matched++;
    }
  }
  if (matched === query.length) return 100 + gaps;
  return null;
}

export class QuickOpenIndex {
  /** path → lowercased name; the name is derived once at add time. */
  private readonly byPath = new Map<string, string>();

  /** Upsert: adding an existing path again changes nothing. */
  add(path: string): void {
    this.byPath.set(path, lastSegment(path).toLowerCase());
  }

  /** No-op for an unknown path (safe against watch-batch races). */
  remove(path: string): void {
    this.byPath.delete(path);
  }

  /**
   * Ranks matching names: score, then shorter name, then path in UTF-16
   * code-unit order. An empty or blank query answers [] — recency lists are
   * the shell's job, not the index's.
   */
  search(query: string, limit: number = DEFAULT_SEARCH_LIMIT): QuickOpenResult[] {
    const q = query.trim().toLowerCase();
    if (q === '') return [];
    const results: QuickOpenResult[] = [];
    for (const [path, name] of this.byPath) {
      const score = scoreName(name, q);
      if (score !== null) results.push({ path, name: lastSegment(path), score });
    }
    results.sort(
      (a, b) =>
        a.score - b.score ||
        a.name.length - b.name.length ||
        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    );
    return results.slice(0, limit);
  }
}

// --- Full text (token inverted index) ---

export interface FullTextResult {
  path: string;
  /** Distinct tokens matched, then term frequency, then path decide rank. */
  score: number;
}

/**
 * Splits text into lowercased tokens: runs of Unicode letters and numbers.
 * `Hello_world!` is `hello`, `world`; `café` and `v2` stay whole. Locale-
 * independent (`toLowerCase`, never `toLocaleLowerCase`).
 */
export function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Tokenized document: token → count. Built once per add/remove, so removal
 * never rescans content.
 */
type TokenCounts = Map<string, number>;

function countTokens(content: string): TokenCounts {
  const counts: TokenCounts = new Map();
  for (const token of tokenize(content)) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return counts;
}

export class FullTextSearch {
  /** token → path → term frequency. */
  private readonly postings = new Map<string, Map<string, number>>();
  /** path → token counts, for O(tokens) removal without the content. */
  private readonly documents = new Map<string, TokenCounts>();

  /** Upsert: re-adding a path replaces its document. */
  add(path: string, content: string): void {
    this.remove(path);
    const counts = countTokens(content);
    this.documents.set(path, counts);
    for (const [token, tf] of counts) {
      let posting = this.postings.get(token);
      if (!posting) {
        posting = new Map();
        this.postings.set(token, posting);
      }
      posting.set(path, tf);
    }
  }

  /** No-op for an unknown path (safe against watch-batch races). */
  remove(path: string): void {
    const counts = this.documents.get(path);
    if (!counts) return;
    for (const token of counts.keys()) {
      const posting = this.postings.get(token);
      posting?.delete(path);
      if (posting?.size === 0) this.postings.delete(token);
    }
    this.documents.delete(path);
  }

  /**
   * Documents containing EVERY query token rank first; among them, more
   * total term frequency wins; ties break by path in UTF-16 code-unit order.
   * An empty or punctuation-only query answers [].
   */
  search(query: string, limit: number = DEFAULT_SEARCH_LIMIT): FullTextResult[] {
    const tokens = [...new Set(tokenize(query))];
    if (tokens.length === 0) return [];
    const scores = new Map<string, { tf: number; matched: number }>();
    for (const token of tokens) {
      const posting = this.postings.get(token);
      if (!posting) continue;
      for (const [path, tf] of posting) {
        const entry = scores.get(path) ?? { tf: 0, matched: 0 };
        entry.tf += tf;
        entry.matched += 1;
        scores.set(path, entry);
      }
    }
    const results: FullTextResult[] = [];
    for (const [path, entry] of scores) {
      // Distinct-token matches dominate: the score packs matched before tf.
      results.push({ path, score: entry.matched * 1e9 + entry.tf });
    }
    results.sort(
      (a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    );
    return results.slice(0, limit);
  }
}

function lastSegment(path: string): string {
  const at = path.lastIndexOf('/');
  return at === -1 ? path : path.slice(at + 1);
}
