/**
 * Spike onemark-76u.1 — experiment B: is the Lezer-driven Live view fast enough?
 * Run: node_modules/.bin/tsx apps/web/spikes/live-view/bench.ts
 * Numbers are directional (shared machine; see HANDOFF.md variance caveat): median of N runs, min in brackets.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS } from '@onemark/engine';

import { buildLiveDecorations } from './liveView.js';

const CORPUS = join(import.meta.dirname, '../../../../fidelity/corpus');
const files = readdirSync(CORPUS).filter((f) => f.endsWith('.md')).sort();
const all = files.map((f) => readFileSync(join(CORPUS, f), 'utf8'));

function upTo(bytes: number): string {
  let out = '';
  for (let i = 0; out.length < bytes; i++) out += all[i % all.length] + '\n';
  return out.slice(0, bytes);
}
const docs: [string, string][] = [
  ['axios README (real doc)', readFileSync(join(CORPUS, 'axios-readme.md'), 'utf8')],
  ['~100 KB', upTo(100_000)],
  ['~1 MB', upTo(1_000_000)],
];

function stat(fn: () => void, n: number): string {
  const t: number[] = [];
  for (let i = 0; i < n; i++) { const s = performance.now(); fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  return `${t[t.length >> 1]!.toFixed(1).padStart(8)} ms [min ${t[0]!.toFixed(1)}]`;
}
async function statAsync(fn: () => Promise<unknown>, n: number): Promise<string> {
  const t: number[] = [];
  for (let i = 0; i < n; i++) { const s = performance.now(); await fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  return `${t[t.length >> 1]!.toFixed(1).padStart(8)} ms [min ${t[0]!.toFixed(1)}]`;
}

const engine = await loadNodeEngine();
const ext = [markdown({ base: markdownLanguage })];
const mk = (doc: string) => EditorState.create({ doc, extensions: ext });

/**
 * Parse up to `upto`, then publish the tree into the state. `ensureSyntaxTree` advances the parser,
 * but `syntaxTree(state)` returns the old snapshot until the state updates. The first version of this
 * benchmark missed that and timed a partial tree (0.0 ms decorations).
 */
function synced(s: EditorState, upto: number): EditorState {
  ensureSyntaxTree(s, upto, 60_000);
  const out = s.update({}).state;
  const covered = syntaxTree(out).length;
  if (covered < upto) throw new Error(`tree covers ${covered} < ${upto}: benchmark would time a partial tree`);
  return out;
}

for (const [label, doc] of docs) {
  console.log(`\n=== ${label}: ${(doc.length / 1000).toFixed(0)} K chars ===`);
  const n = doc.length > 500_000 ? 5 : 9;

  console.log('comrak WASM parse (async, in worker on web)   ', await statAsync(() => engine.parse(doc, GFM_OPTIONS), n));
  console.log('Lezer full parse (sync)                       ', stat(() => { const s = mk(doc); ensureSyntaxTree(s, s.doc.length, 60_000); }, n));

  const base = synced(mk(doc), doc.length);
  // viewport ~ 60 lines in the middle
  const mid = base.doc.line(Math.max(1, base.doc.lines >> 1)).from;
  const vp = [{ from: mid, to: Math.min(doc.length, mid + 3000) }];
  console.log('decorations, viewport only (~3 KB)            ', stat(() => buildLiveDecorations(base, vp), 30));
  if (doc.length <= 200_000) console.log('decorations, WHOLE document (worst case)      ', stat(() => buildLiveDecorations(base, [{ from: 0, to: doc.length }]), 5));

  // one keystroke in the middle: incremental reparse + viewport decorations
  console.log('1 keystroke: incremental reparse + viewport   ', stat(() => {
    const upto = Math.min(base.doc.length + 1, mid + 3000);
    const next = synced(base.update({ changes: { from: mid + 5, insert: 'x' }, selection: { anchor: mid + 6 } }).state, upto);
    buildLiveDecorations(next, [{ from: mid, to: upto }]);
  }, 15));
}
