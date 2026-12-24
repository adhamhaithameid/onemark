/**
 * Finds a text in a drawn note. The parts of a big note that are far from the
 * screen are not on the page; the search counts their matches from their HTML
 * and puts such a part on the page when the user goes to it.
 */
export interface FindPart {
  /** Undefined while the part is not on the page. */
  element(): HTMLElement | undefined;
  /** The part when it is not on the page. Nothing in it runs or loads. */
  inert(): HTMLElement;
  /** Puts it on the page and in the view. */
  reveal(): HTMLElement;
}

const HIDDEN = 'annotation, script, style, template, title, [hidden]';
const BLOCK = 'address, blockquote, br, dd, details, div, dl, dt, figcaption, h1, h2, h3, h4, h5, h6, hr, li, ol, p, pre, section, summary, table, td, th, tr, ul';

/** The text as the user sees it: a new block is a new line, so no match runs over it. */
function textOf(root: HTMLElement): { text: string; nodes: Array<{ node: Text; at: number }> } {
  const nodes: Array<{ node: Text; at: number }> = [];
  let text = '';
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      nodes.push({ node: node as Text, at: text.length });
      // A line break in the HTML is a space on the screen. Same length.
      text += (node as Text).data.replace(/\s/g, ' ');
      return;
    }
    if (!(node instanceof Element) || node.matches(HIDDEN)) return;
    const isBlock = node.matches(BLOCK);
    if (isBlock) text += '\n';
    node.childNodes.forEach(walk);
    if (isBlock) text += '\n';
  };
  root.childNodes.forEach(walk);
  return { text, nodes };
}

function positions(text: string, query: string): Array<[number, number]> {
  const words = query.trim().replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/\s+/g, ' +');
  if (words === '') return [];
  return [...text.matchAll(new RegExp(words, 'giu'))].map((match) => [match.index, match.index + match[0].length]);
}

export const countText = (root: HTMLElement, query: string): number => positions(textOf(root).text, query).length;

export function findRanges(root: HTMLElement, query: string): Range[] {
  const { text, nodes } = textOf(root);
  let i = 0;
  const place = (at: number, isEnd: boolean): [Text, number] => {
    // The end of a match belongs to the node before, not to the next one.
    while (i + 1 < nodes.length && (nodes[i + 1]!.at < at || (!isEnd && nodes[i + 1]!.at === at))) i++;
    const { node, at: start } = nodes[i]!;
    return [node, Math.min(node.length, at - start)];
  };
  return positions(text, query).map(([from, to]) => {
    const range = root.ownerDocument.createRange();
    range.setStart(...place(from, false));
    range.setEnd(...place(to, true));
    return range;
  });
}
