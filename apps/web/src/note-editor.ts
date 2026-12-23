/**
 * What the editor adds for a library of notes (Obsidian's editing aids):
 * links and tags stand out, `[[` and `#` complete, and a click with Cmd or
 * Ctrl follows them. The text stays plain Markdown.
 */
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { findEmoji } from '@onemark/renderer';
import type { Extension } from '@codemirror/state';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

export interface NoteEditorHooks {
  notes(text: string): Promise<Array<{ title: string; path: string }>>;
  tags(): Promise<string[]>;
  follow(target: string, heading?: string): void;
  openTag(tag: string): void;
}

const LINK = String.raw`\[\[([^[\]\n|#]+)(?:#([^[\]\n|]+))?(?:\|[^[\]\n]+)?\]\]`;
const TAG = String.raw`(?<![^\s([,])#(?=[\p{L}\p{N}_/-]*\p{L})([\p{L}\p{N}_/-]+)`;

/** True inside code, where `#` and `[[` are only text. */
function inCode(view: { state: EditorView['state'] }, position: number): boolean {
  for (let node = syntaxTree(view.state).resolveInner(position, 1); ; ) {
    if (/Code|HTML|URL/.test(node.name)) return true;
    if (!node.parent) return false;
    node = node.parent;
  }
}

const decorator = new MatchDecorator({
  regexp: new RegExp(`${LINK}|${TAG}`, 'gu'),
  decorate(add, from, to, match, view) {
    if (inCode(view, from)) return;
    const [, target, heading, tag] = match;
    const attributes: Record<string, string> =
      tag !== undefined
        ? { 'data-tag': tag.toLowerCase() }
        : { 'data-note': (target as string).trim(), ...(heading ? { 'data-heading': heading } : {}) };
    const className = tag !== undefined ? 'om-tag' : 'om-wikilink';
    add(from, to, Decoration.mark({ class: className, attributes }));
  },
});

const highlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorator.createDeco(view);
    }
    update(update: ViewUpdate): void {
      this.decorations = decorator.updateDeco(update, this.decorations);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

export function noteEditor(hooks: NoteEditorHooks): Extension {
  async function complete(context: CompletionContext): Promise<CompletionResult | null> {
    if (inCode(context, context.pos)) return null;
    const link = context.matchBefore(/\[\[[^[\]\n|#]*/);
    if (link) {
      const notes = await hooks.notes(link.text.slice(2));
      const closed = context.state.sliceDoc(context.pos, context.pos + 2) === ']]';
      return {
        from: link.from + 2,
        filter: false,
        options: notes.map(({ title, path }) => ({ label: title, detail: path, apply: closed ? title : `${title}]]` })),
      };
    }
    // Two letters first: a colon alone ends many sentences.
    const emoji = context.matchBefore(/(?<![\p{L}\p{N}:]):[a-z0-9_+-]{2,}/u);
    if (emoji) {
      const options = findEmoji(emoji.text.slice(1)).map(({ name, emoji: sign }) => ({ label: `${sign} ${name}`, apply: sign }));
      return options.length > 0 ? { from: emoji.from, filter: false, options } : null;
    }
    const tag = context.matchBefore(/(?<![^\s([,])#[\p{L}\p{N}_/-]+/u);
    if (!tag) return null;
    return { from: tag.from + 1, options: (await hooks.tags()).map((label) => ({ label })) };
  }

  return [
    highlight,
    autocompletion({ override: [complete], icons: false }),
    EditorView.domEventHandlers({
      mousedown(event) {
        if (!(event.metaKey || event.ctrlKey)) return false;
        const mark = (event.target as Element).closest<HTMLElement>('.om-wikilink, .om-tag');
        if (!mark) return false;
        event.preventDefault();
        const { tag, note, heading } = mark.dataset;
        if (tag !== undefined) hooks.openTag(tag);
        else if (note !== undefined) hooks.follow(note, heading);
        return true;
      },
    }),
  ];
}
