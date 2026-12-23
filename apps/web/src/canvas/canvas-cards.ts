/** The content of a card. It never starts anything: a click on the card does. */
import { el } from '../shell/dom.js';
import type { CanvasNode } from './canvas-file.js';

export interface CardSources {
  /** Markdown as in Read, safe for the page. `path` is the note it comes from. */
  draw(markdown: string, path?: string): Promise<HTMLElement>;
  /** The text of a note of the library, or null when there is none. */
  note(path: string): Promise<string | null>;
  /** The URL of an image of the library, or null. */
  image(path: string): Promise<string | null>;
}

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const NOTE = /\.(md|markdown)$/i;

/** What a screen reader says for a card. */
export function cardName(node: CanvasNode): string {
  switch (node.type) {
    case 'text': return `Card: ${node.text?.trim().slice(0, 80) || 'empty'}`;
    case 'file': return `File: ${node.file}`;
    case 'link': return `Link: ${node.url}`;
    default: return `Group: ${node.label || 'no name'}`;
  }
}

/** Only web links open. A canvas can come from anybody. */
export const webLink = (url: string | undefined): string | undefined => (url && /^https?:\/\//i.test(url) ? url : undefined);

/** Markdown with the style of a note. */
async function drawNote(markdown: string, sources: CardSources, path?: string): Promise<HTMLElement> {
  const note = await sources.draw(markdown, path);
  note.classList.add('markdown-body');
  return note;
}

async function fileContent(path: string, sources: CardSources): Promise<HTMLElement> {
  const title = el('div', 'om-card-title', path.split('/').pop() as string);
  title.dir = 'auto';
  const gone = el('p', 'om-card-gone', 'This file is not in the library.');
  if (IMAGE.test(path)) {
    const url = await sources.image(path);
    if (url === null) return el('div', '', title, gone);
    const image = el('img');
    image.src = url;
    image.alt = path;
    image.draggable = false;
    return el('div', 'om-card-image', image);
  }
  if (!NOTE.test(path)) return el('div', '', title);
  const text = await sources.note(path);
  return el('div', '', title, text === null ? gone : await drawNote(text, sources, path));
}

/** Two cards with the same key look the same. */
export const contentKey = (node: CanvasNode): string => JSON.stringify([node.type, node.text, node.file, node.url, node.label]);

export async function cardContent(node: CanvasNode, sources: CardSources): Promise<HTMLElement> {
  if (node.type === 'group') return el('div', 'om-card-group-name', node.label ?? '');
  if (node.type === 'file') return fileContent(node.file as string, sources);
  if (node.type === 'link') {
    const url = webLink(node.url);
    return el('div', '', el('div', 'om-card-title', url ? new URL(url).hostname : 'Link'), el('p', 'om-card-url', node.url ?? ''));
  }
  return drawNote(node.text ?? '', sources);
}
