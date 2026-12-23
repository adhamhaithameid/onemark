// @vitest-environment jsdom
/** Diagrams: the code block that the renderer emits, and the SVG that replaces it. */

import { beforeAll, describe, expect, it } from 'vitest';
import { loadNodeEngine } from '@onemark/engine/node';
import { GFM_OPTIONS, type MarkdownEngine } from '@onemark/engine';
import { hydrateMermaid, renderToSafeHtml, renderToUnsafeHtml } from '../src/index.js';

let engine: MarkdownEngine;

beforeAll(async () => {
  engine = await loadNodeEngine();
});

const DIAGRAM = 'graph TD\nA[One] -->|label| B{Two}\nB --> C[Three]\n';

describe('mermaid placeholders (task 1.7)', () => {
  it('emits an inert language-mermaid code block for ```mermaid fences', async () => {
    const ast = await engine.parse('```mermaid\n' + DIAGRAM + '```\n', GFM_OPTIONS);
    const html = renderToSafeHtml(ast);
    expect(html).toContain('<pre><code class="language-mermaid">');
    expect(html).toContain('A[One] --&gt;|label| B{Two}');
    expect(html).not.toContain('<svg');
  });

  it('escapes hostile-looking diagram source', async () => {
    const ast = await engine.parse('```mermaid\nA --> "<img src=x onerror=alert(1)>"\n```\n', GFM_OPTIONS);
    const html = renderToSafeHtml(ast);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('survives sanitisation unchanged (class + text are allowlisted)', async () => {
    const ast = await engine.parse('```mermaid\n' + DIAGRAM + '```\n', GFM_OPTIONS);
    expect(renderToSafeHtml(ast)).toBe(renderToUnsafeHtml(ast));
  });

  it('leaves ordinary code fences alone', async () => {
    const ast = await engine.parse('```text\ngraph TD\n```\n', GFM_OPTIONS);
    const html = renderToSafeHtml(ast);
    expect(html).not.toContain('language-mermaid');
    expect(html).toContain('<pre><code class="language-text">');
  });
});

describe('hydrateMermaid', () => {
  const page = (...sources: string[]): HTMLElement => {
    const root = document.createElement('div');
    for (const source of sources) {
      const code = document.createElement('code');
      code.className = 'language-mermaid';
      code.textContent = source;
      const pre = document.createElement('pre');
      pre.append(code);
      root.append(pre);
    }
    document.body.replaceChildren(root);
    return root;
  };

  it('draws diagrams with ids that never repeat', async () => {
    const root = page(DIAGRAM, DIAGRAM, 'pie\n"a" : 1\n"b" : 2');
    expect(await hydrateMermaid(root)).toBe(3);
    expect(root.querySelectorAll('.onemark-mermaid > svg')).toHaveLength(3);
    const ids = [...root.querySelectorAll('[id]')].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('lets nothing active out of a hostile diagram', async () => {
    const root = page('graph TD\nA["<img src=x onerror=alert(1)><script>1</script>"] --> B\nclick A "javascript:alert(1)"');
    await hydrateMermaid(root);
    expect(root.querySelector('script, img, foreignObject, image')).toBeNull();
    for (const el of root.querySelectorAll('*')) {
      for (const { name, value } of el.attributes) {
        expect(name.startsWith('on')).toBe(false);
        expect(value).not.toMatch(/^\s*javascript:/i);
      }
    }
  });

  it('keeps the source of a broken diagram and says why', async () => {
    const root = page('graph TD\nA --> --> B[');
    expect(await hydrateMermaid(root)).toBe(0);
    expect(root.querySelector('.onemark-mermaid-error')?.textContent).toMatch(/error/);
    expect(root.querySelector('code')?.textContent).toContain('A --> --> B[');
    expect(await hydrateMermaid(root)).toBe(0); // no second try, no second message
    expect(root.querySelectorAll('.onemark-mermaid-error')).toHaveLength(1);
  });
});
