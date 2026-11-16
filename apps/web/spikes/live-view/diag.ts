// Spike onemark-76u.1 — diagnose the two disagreement clusters from agreement.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { markdownLanguage } from '@codemirror/lang-markdown';
import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS, walk } from '@onemark/engine';

const CORPUS = join(import.meta.dirname, '../../../../fidelity/corpus');
const engine = await loadNodeEngine();
const files = readdirSync(CORPUS).filter((f) => f.endsWith('.md')).sort();

// 1. agreement on block structure for docs WITHOUT frontmatter
let nfm = 0, nfmAgree = 0, totalComrak = 0, totalRule = 0;
// 2. link classification
const kinds: Record<string, number> = {};
const samples: Record<string, string[]> = {};
const add = (k: string, s: string) => { kinds[k] = (kinds[k] ?? 0) + 1; (samples[k] ??= []).length < 4 && samples[k]!.push(s); };

for (const f of files) {
  const src = readFileSync(join(CORPUS, f), 'utf8');
  const ast = await engine.parse(src, GFM_OPTIONS);
  const hasFm = (ast.children ?? []).some((n) => n.type === 'frontmatter');
  const tree = markdownLanguage.parser.parse(src);

  if (!hasFm) {
    nfm++;
    const ls: string[] = [];
    for (let c = tree.topNode.firstChild; c; c = c.nextSibling) ls.push(c.name);
    const cs = (ast.children ?? []).map((n) => n.type);
    const lez = ls.filter((n) => !['LinkReference'].includes(n)).length;
    if (lez === cs.length) nfmAgree++;
  }

  let comrakLinks = 0;
  walk(ast, (n) => { if (n.type === 'link') comrakLinks++; });
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const defined = new Set<string>();
  tree.iterate({ enter(n) {
    if (n.name === 'LinkReference') {
      const lbl = n.node.getChild('LinkLabel');
      if (lbl) defined.add(norm(src.slice(lbl.from + 1, lbl.to - 1)));
    }
  } });
  let lezerRule = 0; // links the extension would style: has URL, or label is defined
  tree.iterate({ enter(n) {
    if (n.name !== 'Link') return;
    const node = n.node;
    const hasUrl = !!node.getChild('URL');
    const raw = src.slice(n.from, n.to);
    const text = raw.replace(/\s+/g, ' ').slice(0, 50);
    if (hasUrl) { add('inline link [t](url)', text); lezerRule++; return; }
    const m = /^\[((?:[^\]\\]|\\.)*)\](?:\[((?:[^\]\\]|\\.)*)\])?$/.exec(raw);
    const label = m ? norm(m[2] ? m[2] : m[1]!) : '';
    const isDefined = defined.has(label);
    const shape = /^\[[^\]]*\]\[[^\]]*\]$/.test(raw) ? 'reference' : 'shortcut';
    add(`${shape} ${isDefined ? 'DEFINED' : 'UNDEFINED (false positive)'}`, `${f}: ${text}`);
    if (isDefined) lezerRule++;
  } });
  totalComrak += comrakLinks; totalRule += lezerRule;
}
console.log(`links: comrak=${totalComrak}  extension-rule(Lezer + URL-or-defined-label)=${totalRule}`);
console.log(`docs without frontmatter: ${nfm}; same top-level block COUNT in both parsers: ${nfmAgree}`);
console.log('Lezer Link nodes by shape:');
for (const [k, v] of Object.entries(kinds)) console.log(`  ${k.padEnd(26)} ${v}`, '\n     e.g.', samples[k]);
