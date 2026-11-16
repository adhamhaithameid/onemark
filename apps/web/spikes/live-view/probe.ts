// Spike onemark-76u.1 — probe: what do comrak and Lezer each know about marker positions?
import { markdownLanguage } from '@codemirror/lang-markdown';
import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS, walk } from '@onemark/engine';

const sample = '# Héllo **bold** and `code`\n\n- [x] done ~~gone~~ [link](http://a.b)\n\n> quote *em*\n';

const engine = await loadNodeEngine();
const ast = await engine.parse(sample, GFM_OPTIONS);
console.log('--- comrak (type, start→end line:col/byteOffset, literal) ---');
walk(ast, (n) => {
  const p = n.position;
  console.log(
    n.type.padEnd(14),
    p ? `${p.start.line}:${p.start.column}/${p.start.offset} → ${p.end.line}:${p.end.column}/${p.end.offset}` : 'no-position',
    n.literal !== undefined ? JSON.stringify(n.literal) : '',
  );
});

console.log('--- lezer (name from-to in UTF-16 units) ---');
const tree = markdownLanguage.parser.parse(sample);
tree.iterate({
  enter(node) {
    console.log(node.name.padEnd(16), `${node.from}-${node.to}`, JSON.stringify(sample.slice(node.from, node.to)).slice(0, 40));
  },
});
console.log('string length (UTF-16):', sample.length, ' bytes (UTF-8):', Buffer.byteLength(sample));
