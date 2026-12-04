#!/usr/bin/env node
/** axios first-difference via the REAL structuralDiff rules (R3-aware). */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from './normalize.mjs';
import { loadNodeEngine } from '@onemark/engine/node';
import { renderToSafeHtml } from '@onemark/renderer';
import { JSDOM } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'corpus', 'axios-readme.md'), 'utf8');
const golden = readFileSync(join(root, 'golden', 'axios-readme.html'), 'utf8');

const engine = await loadNodeEngine();
const ast = await engine.parse(source, {
  dialect: 'gfm',
  extensions: { tables: true, strikethrough: true, autolink: true, taskList: true, footnotes: true, alerts: true, math: true, frontmatter: true },
});
const dom = new JSDOM('');
const ours = renderToSafeHtml(ast, { window: dom.window });
const a = normalize(ours);
const b = normalize(golden);

const path = (n) => `${n.tag}<${(n.attrs ? JSON.stringify(n.attrs) : '').slice(0, 60)}>`;
function firstDiff(x, y, p) {
  if ((x?.tag ?? null) !== (y?.tag ?? null)) return `${p}: tag <${x?.tag}> vs <${y?.tag}>`;
  if (x.tag === '#text') return x.value === y.value ? null : `${p}: text ${JSON.stringify(x.value.slice(0, 80))} vs ${JSON.stringify(y.value.slice(0, 80))}`;
  const ka = Object.keys(x.attrs ?? {}), kb = Object.keys(y.attrs ?? {});
  if (ka.length !== kb.length) return `${p}: attr-count ${ka.length}(${ka}) vs ${kb.length}(${kb}) at ${path(x)}`;
  for (const k of ka) {
    if (x.attrs[k] === y.attrs[k]) continue;
    if (x.tag === 'img' && k === 'src' && (x.attrs[k] === '[camo]' || y.attrs[k] === '[camo]')) {
      if (x.attrs[k] && y.attrs[k]) continue;
    }
    return `${p}: attr ${k}: ${JSON.stringify(String(x.attrs[k]).slice(0, 70))} vs ${JSON.stringify(String(y.attrs[k]).slice(0, 70))}`;
  }
  const ca = x.children ?? [], cb = y.children ?? [];
  if (ca.length !== cb.length) return `${p}: child-count ${ca.length} vs ${cb.length} at ${path(x)}`;
  for (let i = 0; i < ca.length; i++) {
    const hit = firstDiff(ca[i], cb[i], `${p}[${i}]`);
    if (hit) return hit;
  }
  return null;
}
console.log('first structural diff:', firstDiff(a, b, '') ?? 'NONE — structurally equal');

// Drill into the mismatching paragraph: body child 406.
const bodyOurs = a.children?.[0]?.children?.find((c) => c.tag === 'body') ?? a.children?.[1]?.children?.find((c) => c.tag === 'body');
const show = (node, label, depth = 0) => {
  if (!node) return console.log(`${label}: null`);
  console.log(`${'  '.repeat(depth)}${node.tag} ${JSON.stringify(node.attrs ?? {}).slice(0, 90)}${node.tag === '#text' ? ` ${JSON.stringify(node.value.slice(0, 90))}` : ''}`);
  for (const c of node.children ?? []) show(c, label, depth + 1);
};
const findBody = (t) => t.children?.flatMap((c) => c.children ?? []).find((c) => c.tag === 'body');
const bo = findBody(a), bg = findBody(b);
const po = bo.children[406], pg = bg.children[406];
console.log('\nOURS child[406]:');
show(po, 'ours');
console.log('\nGOLDEN child[406]:');
show(pg, 'golden');
console.log('\ncontext ours[404..408]:', bo.children.slice(404, 409).map((c) => c.tag).join(','));
console.log('context golden[404..408]:', bg.children.slice(404, 409).map((c) => c.tag).join(','));
