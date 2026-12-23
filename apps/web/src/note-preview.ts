/**
 * What the reading view adds to GitHub's rendering: links between notes,
 * tags, images from the library, and tasks that can be ticked.
 *
 * It works on the sanitised page after the renderer is done, so the output
 * that the fidelity suites compare with GitHub stays the same. It only
 * creates elements with DOM calls and never parses markup.
 */
import { GFM_OPTIONS, walk, type MarkdownEngine } from '@onemark/engine';

import { loadEmbeds } from './embeds.js';

export interface NotePreviewHooks {
  /** The path of the note on screen. */
  currentPath(): string;
  resolve(target: string, from: string): Promise<string | null>;
  /** A URL for an image of the library, or null when there is none. */
  image(path: string): Promise<string | null>;
  /** The path of a file with this name, anywhere in the library, or null. */
  findFile(name: string): Promise<string | null>;
  /** The text of a note, or null. */
  note(path: string): Promise<string | null>;
  draw(markdown: string, path: string, trail: readonly string[]): Promise<HTMLElement>;
  openNote(path: string, heading?: string): void;
  /** A click on a link to a note that does not exist yet. */
  createNote(name: string): void;
  openTag(tag: string): void;
}

/** Text that is code, or that is a link already. */
const SKIP = 'a, code, pre, script, style, .katex, .mermaid, svg';
// The same rules as `crates/onemark-index/src/extract.rs`.
const TOKEN =
  /!?\[\[([^[\]\n|#]+)(#[^[\]\n|]+)?(?:\|([^[\]\n]+))?\]\]|(?<![^\s([,])#(?=[\p{L}\p{N}_/-]*\p{L})([\p{L}\p{N}_/-]+)/gu;

/** Joins a relative link to the folder of the note; null when it leaves. */
export function resolveRelative(from: string, link: string): string | null {
  const parts = link.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const segment of link.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment !== '..') parts.push(segment);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join('/');
}

/**
 * Makes `<picture>` follow the theme of the app, which can differ from the
 * theme of the system. The images themselves never change.
 */
export function applyPictureTheme(root: ParentNode, theme: 'light' | 'dark'): void {
  for (const source of root.querySelectorAll<HTMLSourceElement>('picture > source[media]')) {
    source.media = source.media.replace(/\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)/gi, (_, wanted: string) =>
      wanted.toLowerCase() === theme ? '(min-width: 0px)' : '(max-width: 0px)',
    );
  }
}

/** The part of a URL that can be a path in the library. */
function libraryPath(url: string): string | null {
  if (url === '' || url.startsWith('#') || url.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  try {
    return decodeURIComponent(url.split(/[?#]/)[0] as string);
  } catch {
    return null;
  }
}

/** The link of one `[[note]]`, `![[embed]]` or `#tag`. */
function tokenLink([whole, target, heading, label, tag]: RegExpMatchArray): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = '#';
  if (tag !== undefined) {
    link.className = 'om-tag';
    link.dataset['tag'] = tag.toLowerCase();
    link.textContent = whole;
    return link;
  }
  link.className = 'om-wikilink';
  link.dataset['note'] = (target as string).trim();
  if (heading) link.dataset['heading'] = heading.slice(1);
  if (whole.startsWith('!')) link.dataset['embed'] = '';
  if (whole.startsWith('!') && label) link.dataset['label'] = label;
  link.textContent = label ?? `${target}${heading ?? ''}`;
  return link;
}

function linkTokens(root: HTMLElement): void {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (/[[#]/.test(node.data) && !node.parentElement?.closest(SKIP)) nodes.push(node);
  }
  for (const node of nodes) {
    const parts: Array<Node | string> = [];
    let end = 0;
    for (const match of node.data.matchAll(TOKEN)) {
      const [whole] = match;
      parts.push(node.data.slice(end, match.index));
      end = match.index + whole.length;
      const link = tokenLink(match);
      parts.push(link);
    }
    if (end > 0) node.replaceWith(...parts, node.data.slice(end));
  }
}

/** The text of a list item without the lists inside it. */
function taskName(item: HTMLElement | null): string {
  let name = '';
  for (const child of item?.childNodes ?? []) {
    if (!(child instanceof HTMLUListElement || child instanceof HTMLOListElement)) name += child.textContent ?? '';
  }
  return name.trim().slice(0, 200);
}

/** Where a part of a page comes from, when it is not the open note. */
export interface EmbedPlace {
  path: string;
  /** The notes around it: a note must not embed itself. */
  trail: readonly string[];
}

export interface NotePreview {
  /** Call with each part that the renderer mounts; resolves when its images are there. */
  enhance(root: HTMLElement, place?: EmbedPlace): Promise<void>;
  destroy(): void;
}

export function createNotePreview(pane: HTMLElement, hooks: NotePreviewHooks): NotePreview {
  async function markMissing(root: HTMLElement, from: string): Promise<void> {
    for (const link of root.querySelectorAll<HTMLElement>('a.om-wikilink')) {
      const path = await hooks.resolve(link.dataset['note'] as string, from);
      link.classList.toggle('om-wikilink--missing', path === null);
    }
  }

  async function loadImages(root: HTMLElement, from: string): Promise<void> {
    for (const image of root.querySelectorAll('img')) {
      const link = libraryPath(image.getAttribute('src') ?? '');
      const path = link === null ? null : resolveRelative(from, link);
      const url = path === null ? null : await hooks.image(path);
      if (url !== null) image.src = url;
    }
    for (const source of root.querySelectorAll<HTMLSourceElement>('picture > source[srcset]')) {
      const images = await Promise.all(
        source.srcset.split(/,\s+/).map(async (candidate) => {
          const [link = '', ...size] = candidate.trim().split(/\s+/);
          const relative = libraryPath(link);
          const path = relative === null ? null : resolveRelative(from, relative);
          return [(path === null ? null : await hooks.image(path)) ?? link, ...size].join(' ');
        }),
      );
      source.srcset = images.join(', ');
    }
  }

  /** Beside the note, from the root, then by its name: the order of Obsidian. */
  async function picture(target: string, from: string): Promise<string | null> {
    for (const path of [resolveRelative(from, target), target]) {
      const url = path === null ? null : await hooks.image(path);
      if (url !== null) return url;
    }
    const path = await hooks.findFile(target.split('/').pop() as string);
    return path === null ? null : hooks.image(path);
  }

  function onClick(event: MouseEvent): void {
    const link = (event.target as Element).closest('a');
    if (!link || event.button !== 0) return;
    const { tag, note, heading } = link.dataset;
    // A link in an embed starts at the note that holds it.
    const from = link.closest<HTMLElement>('[data-from]')?.dataset['from'] ?? hooks.currentPath();
    const href = link.getAttribute('href') ?? '';
    if (tag !== undefined) hooks.openTag(tag);
    else if (note !== undefined) void follow(note, from, heading);
    else if (href.startsWith('#') && href.length > 1) scrollToHeading(pane, href.slice(1));
    else {
      const target = libraryPath(href);
      if (target === null || !/\.(md|markdown)$/i.test(target)) return; // the link policy decides
      void follow(target, from, href.split('#')[1]);
    }
    event.preventDefault();
    event.stopPropagation();
  }

  async function follow(target: string, from: string, heading?: string): Promise<void> {
    const path = await hooks.resolve(target, from);
    if (path === null) hooks.createNote(target);
    else hooks.openNote(path, heading);
  }

  // Capture: this runs before the policy that swallows in-app links.
  pane.addEventListener('click', onClick, true);
  return {
    async enhance(root, place) {
      const from = place?.path ?? hooks.currentPath();
      linkTokens(root);
      // GitHub shows a task as disabled. The owner of a note can tick it.
      // The classes are GitHub's: its stylesheet drops the bullet for them.
      for (const box of root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
        // In a virtualised page the position of a box is unknown.
        box.disabled = root !== pane;
        box.classList.add('task-list-item-checkbox');
        const item = box.closest('li');
        // A screen reader must say which task it is, without its sub-tasks.
        box.setAttribute('aria-label', taskName(item) || 'Task');
        item?.classList.add('task-list-item');
        item?.parentElement?.classList.add('contains-task-list');
      }
      // GitHub hides the link beside a heading from screen readers, so the
      // keyboard must skip it too. The contents panel lists all headings.
      for (const anchor of root.querySelectorAll<HTMLElement>('a.anchor')) anchor.tabIndex = -1;
      await Promise.all([
        markMissing(root, from),
        loadImages(root, from),
        loadEmbeds(root, from, place?.trail ?? [from], { ...hooks, picture }),
      ]);
    },
    destroy: () => pane.removeEventListener('click', onClick, true),
  };
}

/** GitHub prefixes heading ids; a link carries the id without the prefix. */
export function scrollToHeading(pane: HTMLElement, heading: string): void {
  let name = heading;
  try {
    name = decodeURIComponent(heading);
  } catch {
    // a stray `%`: use the text as it is
  }
  const slug = name.trim().toLowerCase().replace(/\s+/g, '-');
  const target = [name, slug]
    .flatMap((id) => [`user-content-${id}`, id])
    .map((id) => pane.querySelector(`#${CSS.escape(id)}`))
    .find((found) => found !== null);
  target?.scrollIntoView({ block: 'start' });
}

/** Ticks the task with this position in the note, and returns the new text. */
export async function toggleTask(engine: MarkdownEngine, source: string, index: number): Promise<string | null> {
  const lines: number[] = [];
  walk(await engine.parse(source, GFM_OPTIONS), (node) => {
    if (node.type === 'task_item' && node.position) lines.push(node.position.start.line);
  });
  const number = lines[index];
  if (number === undefined) return null;
  const all = source.split('\n');
  const line = all[number - 1] ?? '';
  const next = line.replace(/\[([ xX])\]/, (_, mark: string) => (mark === ' ' ? '[x]' : '[ ]'));
  if (next === line) return null;
  all[number - 1] = next;
  return all.join('\n');
}
