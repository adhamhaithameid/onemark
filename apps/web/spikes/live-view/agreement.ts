/**
 * Spike onemark-76u.1 — experiment A: does Lezer agree with comrak?
 *
 * The Live view only STYLES text using Lezer. The Read view renders from
 * comrak and stays authoritative. This measures how often the two disagree on
 * block structure and inline counts, over the frozen golden corpus.
 * A disagreement costs a wrong style in Live view. It never changes the file.
 *
 * Run: node_modules/.bin/tsx apps/web/spikes/live-view/agreement.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { markdownLanguage } from '@codemirror/lang-markdown';
import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS, walk, type MarkdownNode } from '@onemark/engine';

const CORPUS = join(import.meta.dirname, '../../../../fidelity/corpus');

const COMRAK_BLOCK: Record<string, string> = {
  heading: 'heading', paragraph: 'paragraph', block_quote: 'quote', alert: 'quote',
  list: 'list', code_block: 'code', table: 'table', thematic_break: 'hr', html_block: 'html',
  frontmatter: 'frontmatter', footnote_definition: 'footnote',
};
const LEZER_BLOCK = (n: string): string | undefined =>
  /^(ATX|Setext)Heading/.test(n) ? 'heading'
  : n === 'Paragraph' ? 'paragraph'
  : n === 'Blockquote' ? 'quote'
  : n === 'BulletList' || n === 'OrderedList' ? 'list'
  : n === 'FencedCode' || n === 'CodeBlock' ? 'code'
  : n === 'Table' ? 'table'
  : n === 'HorizontalRule' ? 'hr'
  : n === 'HTMLBlock' || n === 'CommentBlock' ? 'html'
  : undefined; // LinkReference etc. are consumed by comrak, ignore

const engine = await loadNodeEngine();
const files = readdirSync(CORPUS).filter((f) => f.endsWith('.md')).sort();

let blocksComrak = 0, blocksLezer = 0, blocksMatched = 0;
const perKind: Record<string, { c: number; l: number; m: number }> = {};
const inlineDiff: Record<string, { c: number; l: number; docsDiffer: number }> = {};
const worst: { f: string; pct: number }[] = [];
let docsFullAgree = 0;
let docsWithFrontmatter = 0;

const bump = (k: string, field: 'c' | 'l' | 'm', n = 1) => {
  (perKind[k] ??= { c: 0, l: 0, m: 0 })[field] += n;
};

for (const f of files) {
  const src = readFileSync(join(CORPUS, f), 'utf8');
  const lineStarts: number[] = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const lineOf = (pos: number) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid]! <= pos) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };

  const ast = await engine.parse(src, GFM_OPTIONS);
  const cBlocks = new Map<string, number>();
  for (const n of ast.children ?? []) {
    const kind = COMRAK_BLOCK[n.type];
    if (!kind || !n.position) continue;
    if (kind === 'frontmatter') docsWithFrontmatter++;
    cBlocks.set(`${kind}@${n.position.start.line}`, 1);
    bump(kind, 'c');
  }
  const lBlocks = new Map<string, number>();
  const tree = markdownLanguage.parser.parse(src);
  for (let c = tree.topNode.firstChild; c; c = c.nextSibling) {
    const kind = LEZER_BLOCK(c.name);
    if (!kind) continue;
    lBlocks.set(`${kind}@${lineOf(c.from)}`, 1);
    bump(kind, 'l');
  }
  let matched = 0;
  for (const k of cBlocks.keys()) if (lBlocks.has(k)) { matched++; bump(k.split('@')[0]!, 'm'); }
  blocksComrak += cBlocks.size; blocksLezer += lBlocks.size; blocksMatched += matched;
  const denom = Math.max(cBlocks.size, lBlocks.size) || 1;
  worst.push({ f, pct: (matched / denom) * 100 });
  if (matched === cBlocks.size && matched === lBlocks.size) docsFullAgree++;

  // inline counts
  const cc: Record<string, number> = { strong: 0, emph: 0, code: 0, strike: 0, link: 0 };
  walk(ast, (n: MarkdownNode) => {
    if (n.type === 'strong') cc['strong']!++;
    else if (n.type === 'emph') cc['emph']!++;
    else if (n.type === 'code') cc['code']!++;
    else if (n.type === 'strikethrough') cc['strike']!++;
    else if (n.type === 'link') cc['link']!++;
  });
  const lc: Record<string, number> = { strong: 0, emph: 0, code: 0, strike: 0, link: 0 };
  tree.iterate({ enter(n) {
    if (n.name === 'StrongEmphasis') lc['strong']!++;
    else if (n.name === 'Emphasis') lc['emph']!++;
    else if (n.name === 'InlineCode') lc['code']!++;
    else if (n.name === 'Strikethrough') lc['strike']!++;
    else if (n.name === 'Link') lc['link']!++;
  } });
  for (const k of Object.keys(cc)) {
    const e = (inlineDiff[k] ??= { c: 0, l: 0, docsDiffer: 0 });
    e.c += cc[k]!; e.l += lc[k]!; if (cc[k] !== lc[k]) e.docsDiffer++;
  }
}

const pct = (a: number, b: number) => (b === 0 ? 'n/a' : `${((a / b) * 100).toFixed(1)}%`);
console.log(`documents: ${files.length}  (${docsWithFrontmatter} with frontmatter)`);
console.log(`documents with identical top-level block structure: ${docsFullAgree}/${files.length} (${pct(docsFullAgree, files.length)})`);
console.log(`top-level blocks  comrak=${blocksComrak}  lezer=${blocksLezer}  matched(kind+start line)=${blocksMatched}`);
console.log(`  comrak blocks Lezer agrees with: ${pct(blocksMatched, blocksComrak)}`);
console.log('\nper block kind (comrak count / lezer count / matched):');
for (const [k, v] of Object.entries(perKind).sort()) console.log(`  ${k.padEnd(12)} ${String(v.c).padStart(6)} ${String(v.l).padStart(6)} ${String(v.m).padStart(6)}  agree-of-comrak ${pct(v.m, v.c)}`);
console.log('\ninline element totals (comrak / lezer), docs where counts differ:');
for (const [k, v] of Object.entries(inlineDiff)) console.log(`  ${k.padEnd(8)} ${String(v.c).padStart(6)} ${String(v.l).padStart(6)}   differ in ${v.docsDiffer}/${files.length} docs`);
console.log('\nlowest-agreement documents:');
for (const w of worst.sort((a, b) => a.pct - b.pct).slice(0, 8)) console.log(`  ${w.pct.toFixed(0).padStart(3)}%  ${w.f}`);
