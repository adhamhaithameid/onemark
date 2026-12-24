/** The panel beside a note: contents, links to it, and its numbers. */
import { GFM_OPTIONS, walk, type MarkdownEngine, type MarkdownNode } from '@onemark/engine';

import type { NoteRow } from '../note-index.js';
import { el } from './dom.js';
import { noteDate } from './note-list.js';

export interface InfoPanelHooks {
  engine: MarkdownEngine;
  onHeading(index: number, line: number): void;
  onOpen(path: string): void;
}

export type InfoPart = 'contents' | 'links' | 'details';

export interface InfoPanel {
  el: HTMLElement;
  /** True when the focus is in this part. */
  isAt(part: InfoPart): boolean;
  show(part: InfoPart): void;
  render(text: string, about: { backlinks: NoteRow[]; mentions: NoteRow[]; modifiedAt: number | undefined }): Promise<void>;
}

function textOf(node: MarkdownNode): string {
  let out = '';
  walk(node, (n) => {
    if (n.literal && (n.type === 'text' || n.type === 'code')) out += n.literal;
  });
  return out;
}

export function createInfoPanel(hooks: InfoPanelHooks): InfoPanel {
  const root = el('aside', 'om-info');
  root.setAttribute('aria-label', 'About this note');
  let turn = 0;

  function section(title: string, rows: HTMLElement[], empty: string, part?: InfoPart): HTMLElement {
    const node = el('section', '', el('h2', '', title), ...(rows.length > 0 ? rows : [el('p', 'om-info-empty', empty)]));
    if (part) {
      node.dataset['part'] = part;
      node.tabIndex = -1;
      node.setAttribute('aria-label', title);
    }
    return node;
  }

  const partNode = (part: InfoPart): HTMLElement | null => root.querySelector(`[data-part="${part}"]`);

  function link(label: string, onClick: () => void, level = 1): HTMLButtonElement {
    const button = el('button', 'om-info-row', label || 'Untitled');
    button.type = 'button';
    button.dir = 'auto';
    button.style.setProperty('--depth', String(level - 1));
    button.addEventListener('click', onClick);
    return button;
  }

  return {
    el: root,
    isAt: (part) => partNode(part)?.contains(document.activeElement) === true,
    show(part) {
      const node = partNode(part);
      node?.scrollIntoView?.({ block: 'start' });
      (node?.querySelector<HTMLElement>('button') ?? node)?.focus({ preventScroll: true });
    },
    async render(text, { backlinks, mentions, modifiedAt }) {
      const current = ++turn;
      const headings: Array<{ level: number; text: string; line: number }> = [];
      const tree = await hooks.engine.parse(text, GFM_OPTIONS).catch(() => undefined);
      if (current !== turn) return; // newer text is on its way
      let paragraphs = 0;
      if (tree) {
        walk(tree, (node) => {
          if (node.type === 'paragraph') paragraphs++;
          if (node.type !== 'heading') return;
          headings.push({
            level: Number(node.attrs?.['level'] ?? 1),
            text: textOf(node),
            line: node.position?.start.line ?? 1,
          });
        });
      }
      const top = Math.min(6, ...headings.map((h) => h.level));
      const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
      const number = (value: number): string => value.toLocaleString(undefined, { numberingSystem: 'latn' });
      const fact = (name: string, value: string): HTMLElement =>
        el('div', 'om-info-fact', el('span', '', name), el('span', '', value));
      root.replaceChildren(
        section(
          'Contents',
          headings.map((h, i) => link(h.text, () => hooks.onHeading(i, h.line), h.level - top + 1)),
          'Headings show here.',
          'contents',
        ),
        section(
          'Linked from',
          backlinks.map((note) => link(note.title, () => hooks.onOpen(note.path))),
          'No other note links here.',
          'links',
        ),
        // Nothing to say is nothing to show: most notes have none.
        ...(mentions.length > 0
          ? [section('Named in', mentions.map((note) => link(note.title, () => hooks.onOpen(note.path))), '')]
          : []),
        section(
          'Details',
          [
            fact('Words', number(words)),
            fact('Characters', number([...text].length)),
            fact('Paragraphs', number(paragraphs)),
            fact('Reading time', `${Math.max(1, Math.round(words / 220))} min`),
            ...(modifiedAt ? [fact('Changed', noteDate(modifiedAt))] : []),
          ],
          '',
          'details',
        ),
      );
    },
  };
}
