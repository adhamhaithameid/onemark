/**
 * Embeds: `![[Note]]`, `![[Note#Heading]]` and `![[picture.png]]` show the
 * content in place, as in Obsidian. The content goes through the pipeline of
 * Read. An embed that cannot show stays a link.
 */

export interface EmbedSources {
  resolve(target: string, from: string): Promise<string | null>;
  /** The text of a note, or null. */
  note(path: string): Promise<string | null>;
  /** The URL of an image of the library, by its path or only its name, or null. */
  picture(target: string, from: string): Promise<string | null>;
  /** Draws a part of the note at `path`, with the embeds in it. */
  draw(markdown: string, path: string, trail: readonly string[]): Promise<HTMLElement>;
}

/** An embed in an embed in an embed is still read; more is a loop or a maze. */
const MAX_DEPTH = 4;
const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;

const plain = (heading: string): string => heading.replace(/[*_`~[\]#]/g, '').trim().replace(/[\s-]+/g, ' ').toLowerCase();

/** The text without its YAML block. */
const withoutFrontMatter = (text: string): string => text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '');

/** The part under a heading, with the heading; null when there is none. */
export function sectionOf(text: string, heading: string): string | null {
  const lines = text.split('\n');
  let fence: string | undefined;
  let start: { line: number; level: number } | undefined;
  for (const [i, line] of lines.entries()) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) fence = fence === undefined ? mark : mark.startsWith(fence) ? undefined : fence;
    // A comment in a code block looks like a heading.
    const found = fence === undefined && !mark ? /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(line) : null;
    if (!found) continue;
    const level = (found[1] as string).length;
    if (start && level <= start.level) return lines.slice(start.line, i).join('\n');
    if (!start && plain(found[2] as string) === plain(heading)) start = { line: i, level };
  }
  return start ? lines.slice(start.line).join('\n') : null;
}

async function pictureBox(link: HTMLElement, from: string, sources: EmbedSources): Promise<HTMLElement | null> {
  const target = link.dataset['note'] as string;
  const url = await sources.picture(target, from);
  if (url === null) return null;
  const image = document.createElement('img');
  image.src = url;
  const label = link.dataset['label'] ?? '';
  // Obsidian writes the width where a link has its text: `![[a.png|300]]`.
  const [, width, height] = /^(\d{1,4})(?:x(\d{1,4}))?$/.exec(label) ?? [];
  if (width) image.width = Number(width);
  if (height) image.height = Number(height);
  image.alt = width || label === '' ? (target.split('/').pop() as string) : label;
  return image;
}

async function noteBox(link: HTMLElement, from: string, trail: readonly string[], sources: EmbedSources): Promise<HTMLElement | null> {
  const { note, heading } = link.dataset;
  const path = await sources.resolve(note as string, from);
  if (path === null || trail.includes(path) || trail.length >= MAX_DEPTH) return null;
  const text = await sources.note(path);
  const part = text === null ? null : heading ? sectionOf(text, heading) : withoutFrontMatter(text);
  if (part === null) return null;
  const content = await sources.draw(part, path, [...trail, path]);
  // The ids belong to the note around it: a link to a heading must not land here.
  for (const element of content.querySelectorAll('[id]')) element.removeAttribute('id');
  const box = document.createElement('div');
  box.className = 'om-embed';
  box.dataset['from'] = path;
  link.classList.add('om-embed-title');
  link.textContent = heading ? `${note} › ${heading}` : (note as string);
  box.append(link.cloneNode(true), ...content.childNodes);
  return box;
}

/** Fills every embed under `root`; the ones that fail stay links. */
export async function loadEmbeds(root: ParentNode, from: string, trail: readonly string[], sources: EmbedSources): Promise<void> {
  const links = [...root.querySelectorAll<HTMLElement>('a[data-embed]')];
  await Promise.all(
    links.map(async (link) => {
      const isPicture = PICTURE.test(link.dataset['note'] ?? '');
      const box = await (isPicture ? pictureBox(link, from, sources) : noteBox(link, from, trail, sources)).catch(() => null);
      if (box === null) return;
      const paragraph = link.parentElement;
      // A block must not stay inside a paragraph when it is all of it.
      const isAlone = paragraph?.tagName === 'P' && paragraph.textContent === link.textContent && paragraph.children.length === 1;
      (isAlone && !isPicture ? (paragraph as HTMLElement) : link).replaceWith(box);
    }),
  );
}
