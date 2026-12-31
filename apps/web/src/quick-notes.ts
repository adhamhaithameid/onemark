/**
 * Quick notes: short notes on coloured cards. Each one is a Markdown file in
 * one folder, and its colour is a line of its front matter, so every other
 * program can read and change it.
 */
import { setFrontmatterValue } from './frontmatter.js';

export const QUICK_FOLDER = 'Quick Notes';
export const QUICK_COLOURS = ['yellow', 'orange', 'pink', 'purple', 'blue', 'green', 'grey'] as const;
export type QuickColour = (typeof QUICK_COLOURS)[number];

const isColour = (value: string): value is QuickColour => (QUICK_COLOURS as readonly string[]).includes(value);

export interface QuickText {
  colour: QuickColour;
  body: string;
}

/** Where the front matter ends, or 0 without one. */
function bodyStart(source: string): number {
  const block = /^---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(source);
  return block ? block[0].length : 0;
}

/** A note without a colour, or with a colour of another program, is grey. */
export function readQuickNote(source: string): QuickText {
  const start = bodyStart(source);
  const said = /^colou?r:[ \t]*["']?([\w-]+)/im.exec(source.slice(0, start))?.[1]?.toLowerCase() ?? '';
  return { colour: isColour(said) ? said : 'grey', body: source.slice(start).replace(/^(?:\r?\n)+/, '') };
}

/** The new text of the file. Other lines of the front matter stay. */
export function writeQuickNote(source: string, { colour, body }: QuickText): string {
  const start = bodyStart(source);
  const head = source.slice(0, start).replace(/\r\n/g, '\n').replace(/\n?$/, '\n');
  const key = /^colour:/im.test(head) ? 'colour' : 'color';
  const block = (start === 0 ? undefined : setFrontmatterValue(head, key, colour)) ?? `---\ncolor: ${colour}\n---\n`;
  return `${block}\n${body.replace(/\s+$/, '')}\n`;
}

/** A name for the file from the first words of the note. */
export function quickNoteName(body: string, when = new Date()): string {
  const first = body.split('\n').map((line) => line.replace(/^[\s#>*+-]+(?:\[[ xX]\]\s*)?/, '').trim()).find((line) => line !== '') ?? '';
  const words = first
    .replace(/[\\/:*?"<>|#^[\]`\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '');
  const short = [...words].slice(0, 40).join('').replace(/[.\s]+$/, '');
  const two = (n: number): string => String(n).padStart(2, '0');
  return short || `Note ${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())} ${two(when.getHours())}.${two(when.getMinutes())}`;
}
