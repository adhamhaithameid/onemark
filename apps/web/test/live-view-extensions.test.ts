// @vitest-environment jsdom
/**
 * onemark-76u.11 — Live view Lezer extensions: GitHub alerts, math,
 * footnotes and emoji. Until each feature parses, it shows as raw source in
 * Live view ("safe, not wrong"). Acceptance: each feature styled in Live
 * view, and the agreement gate (onemark-76u.12) stays green.
 */

import { describe, expect, it } from 'vitest';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';

import { liveMarkdownExtension } from '../src/live-view/extensions.js';
import { buildLiveDecorations } from '../src/live-view/liveView.js';

function stateAt(doc: string, cursor = doc.length): EditorState {
  const s = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage, extensions: liveMarkdownExtension })],
  });
  ensureSyntaxTree(s, doc.length, 5000);
  return s;
}

/** Class names applied by the decorations (marks and lines), split per class. */
function classes(s: EditorState): string[] {
  const set = buildLiveDecorations(s, [{ from: 0, to: s.doc.length }]);
  const out: string[] = [];
  const it = set.iter();
  while (it.value) {
    const cls = (it.value.spec as { class?: string }).class;
    if (cls) out.push(...cls.split(' '));
    it.next();
  }
  return out;
}
/** Text ranges hidden (replace decorations), for reveal assertions. */
function hidden(s: EditorState): string[] {
  const set = buildLiveDecorations(s, [{ from: 0, to: s.doc.length }]);
  const out: string[] = [];
  const it = set.iter();
  while (it.value) {
    if ((it.value.spec as { class?: string }).class === undefined && it.to > it.from) out.push(s.sliceDoc(it.from, it.to));
    it.next();
  }
  return out;
}

describe('alerts in Live view (onemark-76u.11)', () => {
  it('styles alert lines and knows the kind', () => {
    const doc = '> [!NOTE]\n> careful now\n';
    const cls = classes(stateAt(doc));
    expect(cls).toContain('ol-alert');
    expect(cls).toContain('ol-alert-note');
  });

  it('hides the [!NOTE] tag off the cursor, shows it inside', () => {
    const doc = '> [!NOTE]\n> careful now\n';
    expect(hidden(stateAt(doc, doc.length))).toContain('[!NOTE]');
    const inside = stateAt(doc, doc.indexOf('careful'));
    expect(hidden(inside)).not.toContain('[!NOTE]');
  });

  it('each alert kind gets its own class', () => {
    for (const kind of ['TIP', 'IMPORTANT', 'WARNING', 'CAUTION']) {
      const doc = `> [!${kind}]\n> body\n`;
      expect(classes(stateAt(doc))).toContain(`ol-alert-${kind.toLowerCase()}`);
    }
  });

  it('a quote without an alert tag is not styled as an alert', () => {
    const cls = classes(stateAt('> plain quote\n'));
    expect(cls.join(' ')).not.toContain('ol-alert');
  });
});

describe('math in Live view (onemark-76u.11)', () => {
  it('styles inline math content', () => {
    const cls = classes(stateAt('run $a+b$ fast\n'));
    expect(cls).toContain('ol-math');
  });

  it('hides the $ delimiters off the cursor', () => {
    expect(hidden(stateAt('run $a+b$ fast\n'))).toContain('$');
  });

  it('an unclosed $ stays raw (unsure: no style)', () => {
    expect(classes(stateAt('costs $5 and up\n'))).not.toContain('ol-math');
  });
});

describe('footnotes in Live view (onemark-76u.11)', () => {
  it('styles a footnote definition line', () => {
    expect(classes(stateAt('[^1]: the note text\n'))).toContain('ol-footnote');
  });

  it('styles a footnote reference', () => {
    expect(classes(stateAt('text[^1] continues\n'))).toContain('ol-footnote-ref');
  });

  it('does not mistake a plain bracket for a reference', () => {
    expect(classes(stateAt('text[not] here\n'))).not.toContain('ol-footnote-ref');
  });
});

describe('emoji in Live view (onemark-76u.11)', () => {
  it('styles emoji shortnames', () => {
    expect(classes(stateAt('nice :smile: work\n'))).toContain('ol-emoji');
  });

  it('leaves unknown shortnames raw', () => {
    expect(classes(stateAt(':not-an-emoji-name:\n'))).not.toContain('ol-emoji');
  });
});

describe('the extension keeps ordinary markdown intact', () => {
  it('bold, links and headings still parse and hide', () => {
    const doc = '# T\n\nplain **bold** and [a](http://x.y)\n';
    const h = hidden(stateAt(doc));
    expect(h.filter((t) => t === '**')).toHaveLength(2);
    expect(h).toContain('http://x.y');
  });
});
