/**
 * onemark-76u.12 — the CI agreement gate: Lezer (the Live view's tree) vs
 * comrak (the Read view's source of truth) on the frozen golden corpus.
 *
 * A disagreement can only cost a wrong style in Live view; it may never
 * change the file (ADR-0027). This gate blocks a merge when the agreement
 * number drifts. Promoted from apps/web/spikes/live-view/agreement.ts
 * (baseline 2026-11-15: 99.7% of comrak's top-level blocks matched on kind +
 * start line; inline counts match except links, governed by the rule
 * "hide link marks only with a URL or a defined label").
 *
 * Thresholds sit just under the measured baseline so normal drift blocks
 * while platform noise does not. The gate compares the SAME parser the Live
 * view configures: markdownLanguage + the onemark-76u.11 extensions.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS, walk, type MarkdownEngine, type MarkdownNode } from '@onemark/engine';

import { liveMarkdownExtension } from '../src/live-view/extensions.js';
import { styledLinkCount } from '../src/live-view/liveView.js';
import type { MarkdownParser } from '@lezer/markdown';

const CORPUS = join(import.meta.dirname, '../../../fidelity/corpus');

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
  : n === 'FootnoteDefinition' ? 'footnote' // the 76u.11 extension; comrak also parses footnotes
  : undefined; // LinkReference etc. are consumed by comrak too — ignored

/** Gates, just below the measured baseline (see the bead for the numbers). */
const BLOCK_AGREEMENT_FLOOR = 0.995;
const LINK_RECALL_FLOOR = 0.8;

describe('Lezer/comrak agreement on the golden corpus (onemark-76u.12)', () => {
  it(
    'top-level block structure and inline counts stay within the recorded bounds',
    { timeout: 300_000 },
    async () => {
      const engine: MarkdownEngine = await loadNodeEngine();
      // LanguageSupport.parser widens to the base `Parser`; the markdown
      // parser is a MarkdownParser, which carries `configure`.
      const parser = (markdownLanguage.parser as MarkdownParser).configure(liveMarkdownExtension);
      const files = readdirSync(CORPUS).filter((f) => f.endsWith('.md')).sort();
      expect(files.length).toBeGreaterThan(50); // the corpus must be the frozen one

      let blocksComrak = 0, blocksLezer = 0, blocksMatched = 0;
      let inline: Record<'strong' | 'emph' | 'code' | 'strike', { c: number; l: number }> = {
        strong: { c: 0, l: 0 }, emph: { c: 0, l: 0 }, code: { c: 0, l: 0 }, strike: { c: 0, l: 0 },
      };
      let linksComrak = 0, linksStyled = 0, comrakMath = 0;

      for (const f of files) {
        const src = readFileSync(join(CORPUS, f), 'utf8');
        const lineStarts: number[] = [0];
        for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) lineStarts.push(i + 1);
        const lineOf = (pos: number): number => {
          let lo = 0, hi = lineStarts.length - 1;
          while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid]! <= pos) lo = mid; else hi = mid - 1; }
          return lo + 1;
        };

        // comrak side (the Read view's source of truth)
        const ast = await engine.parse(src, GFM_OPTIONS);
        const cBlocks = new Set<string>();
        for (const n of ast.children ?? []) {
          const kind = COMRAK_BLOCK[n.type];
          if (!kind || !n.position) continue;
          cBlocks.add(`${kind}@${n.position.start.line}`);
        }
        const cc = { strong: 0, emph: 0, code: 0, strike: 0, link: 0, image: 0, math: 0 };
        walk(ast, (n: MarkdownNode) => {
          // comrak spells it `strikethrough`; the counter's key is `strike`.
          const key = n.type === 'strikethrough' ? 'strike' : n.type;
          if (key in cc) cc[key as keyof typeof cc]++;
          else if (n.type === 'math') cc.math++;
        });

        // Lezer side (the Live view's tree), through the state so the
        // sure-link rule can read labels and URLs. `syntaxTree` parses
        // lazily — without ensureSyntaxTree it returns a partial tree and
        // the label definitions at the bottom of a README look undefined
        // (the first gate run measured recall 26% because of exactly this).
        const state = EditorState.create({
          doc: src,
          extensions: [markdown({ base: markdownLanguage, extensions: liveMarkdownExtension })],
        });
        ensureSyntaxTree(state, src.length, 5000);
        const tree = parser.parse(src);
        const lBlocks = new Set<string>();
        const lc = { strong: 0, emph: 0, code: 0, strike: 0 };
        tree.iterate({
          enter(n) {
            const kind = LEZER_BLOCK(n.name);
            if (kind) lBlocks.add(`${kind}@${lineOf(n.from)}`);
            if (n.name === 'StrongEmphasis') lc.strong++;
            else if (n.name === 'Emphasis') lc.emph++;
            else if (n.name === 'InlineCode') lc.code++;
            else if (n.name === 'Strikethrough') lc.strike++;
          },
        });

        let matched = 0;
        for (const k of cBlocks) if (lBlocks.has(k)) matched++;
        blocksComrak += cBlocks.size;
        blocksLezer += lBlocks.size;
        blocksMatched += matched;

        inline.strong.c += cc.strong; inline.strong.l += lc.strong;
        inline.emph.c += cc.emph; inline.emph.l += lc.emph;
        inline.code.c += cc.code; inline.code.l += lc.code;
        inline.strike.c += cc.strike; inline.strike.l += lc.strike;
        linksComrak += cc.link + cc.image;
        comrakMath += cc.math;
        // False positives are checked per document: styling a link or image
        // comrak does not see is the one wrong direction for the Live view.
        // (The first gate run caught this comparison's own bug: comrak
        // counts images separately, the Live view styles Link+Image alike.)
        // Justified exception, recorded here on purpose: comrak's math
        // extension (ON in this engine, "parsed but left untypeset") swallows
        // links that contain `$…$` spans — the axios README has one. Lezer
        // matches GitHub there, so a Lezer-styled link comrak misses is
        // forgiven only while that document also produced comrak math nodes.
        const styled = styledLinkCount(state);
        linksStyled += styled;
        const falsePositives = styled - (cc.link + cc.image);
        if (falsePositives > 0) {
          expect(falsePositives, `${f}: unexplained over-styling`).toBeLessThanOrEqual(cc.math);
        }
      }

      // The recorded baseline metric (ADR-0027, the bead): agreement OF
      // COMRAK's top-level blocks — "99.7% of comrak's 15511 top-level
      // blocks matched (kind + start line)". Lezer legitimately sees more
      // blocks than comrak (paragraph splits around link references), so
      // max(comrak, lezer) would measure a different, stricter thing.
      const agreement = blocksMatched / Math.max(blocksComrak, 1);
      // eslint-disable-next-line no-console
      console.log(
        `agreement: ${blocksMatched}/${blocksComrak} comrak blocks matched ` +
        `(${(agreement * 100).toFixed(2)}%) [lezer total ${blocksLezer}]; inline ` +
        Object.entries(inline).map(([k, v]) => `${k} ${v.l}/${v.c}`).join(', ') +
        `; links+images styled ${linksStyled}/${linksComrak}`,
      );

      expect(agreement).toBeGreaterThanOrEqual(BLOCK_AGREEMENT_FLOOR);
      for (const [k, v] of Object.entries(inline)) {
        // Over-styling is always wrong (a false-positive style). Under-
        // styling is safe (raw markers) and is bounded by the elements
        // comrak hid inside its math nodes, which the Live view leaves raw.
        expect(v.l, `inline ${k} over-styled`).toBeLessThanOrEqual(v.c);
        expect(v.c - v.l, `inline ${k} under-styled beyond math content`).toBeLessThanOrEqual(comrakMath);
      }
      // No false positives already held per document; recall floor catches a
      // regression in the sure-link rule (baseline ~0.86, see the bead).
      expect(linksStyled / Math.max(linksComrak, 1)).toBeGreaterThanOrEqual(LINK_RECALL_FLOOR);
    },
  );
});
