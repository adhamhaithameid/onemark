/**
 * Diagrams: turns ```mermaid code blocks on the page into SVG.
 *
 * Pele (Obsidian's renderer) draws them. It is synchronous and small. What it
 * cannot draw goes to mermaid.js, which GitHub uses. Both load on the first
 * diagram, so a note without one never pays for them.
 *
 * A diagram is document content and gets no trust: Pele escapes its text and
 * loads no images, mermaid runs in its strict mode, and the SVG of both goes
 * through DOMPurify before it enters the page.
 */

import createDOMPurify from 'dompurify';

type Draw = (source: string, id: string) => Promise<string>;

const drawWithPele: Draw = async (source, id) => {
  const { render } = await import('pele');
  return render(source, { idPrefix: id, images: false }).svg;
};

let mermaidReady: Promise<typeof import('mermaid')['default']> | undefined;
const drawWithMermaid: Draw = async (source, id) => {
  mermaidReady ??= import('mermaid').then(({ default: mermaid }) => {
    const dark = document.documentElement.dataset['theme'] === 'dark';
    // SVG text only: the sanitiser below removes HTML labels.
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, theme: dark ? 'dark' : 'default' });
    return mermaid;
  });
  return (await (await mermaidReady).render(id, source)).svg;
};

/** Unique on the page: two diagrams with one id share arrows and clips. */
let nextId = 0;

async function draw(source: string): Promise<string> {
  const id = `onemark-diagram-${nextId++}`;
  let svg: string;
  try {
    svg = await drawWithPele(source, id);
  } catch {
    svg = await drawWithMermaid(source, id);
  }
  return createDOMPurify(window).sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['style'],
    FORBID_TAGS: ['foreignObject', 'image', 'script'],
  });
}

/**
 * Draws every diagram under `root` and returns how many. A diagram with an
 * error keeps its source on the page, with the reason above it.
 */
export async function hydrateMermaid(root: ParentNode = document): Promise<number> {
  let drawn = 0;
  for (const code of root.querySelectorAll<HTMLElement>('pre:not([data-diagram]) > code.language-mermaid')) {
    const pre = code.parentElement as HTMLElement;
    pre.dataset['diagram'] = 'drawing'; // a second pass must not start again
    const source = code.textContent ?? '';
    try {
      const svg = await draw(source);
      const holder = document.createElement('div');
      holder.className = 'onemark-mermaid';
      holder.innerHTML = svg;
      holder.querySelector('svg')?.setAttribute('role', 'img');
      pre.replaceWith(holder);
      drawn += 1;
    } catch (error) {
      pre.dataset['diagram'] = 'error';
      const reason = document.createElement('p');
      reason.className = 'onemark-mermaid-error';
      reason.textContent = `This diagram has an error: ${error instanceof Error ? error.message : String(error)}`;
      pre.before(reason);
    }
  }
  return drawn;
}
