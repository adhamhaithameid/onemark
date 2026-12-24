// @vitest-environment jsdom
import { CompletionContext } from '@codemirror/autocomplete';
import { markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { noteEditor } from '../src/note-editor.js';

const hooks = {
  notes: vi.fn(async (text: string) => [{ title: 'Launch plan', path: 'docs/Plan.md' }].filter((n) => n.title.toLowerCase().includes(text))),
  tags: vi.fn(async () => ['work', 'work/launch']),
  follow: vi.fn(),
  openTag: vi.fn(),
};
let view: EditorView;
function editor(doc: string): void {
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: [markdown(), noteEditor(hooks)] }) });
}
afterEach(() => {
  view.destroy();
  vi.clearAllMocks();
});

const press = (selector: string, metaKey: boolean): boolean =>
  view.contentDOM.querySelector(selector)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, metaKey, button: 0 }));

describe('links and tags in the editor', () => {
  it('stand out in text and never in code', () => {
    editor('See [[Plan#Goals|the plan]] #Work/x `#code [[no]]` a#b\n');
    expect([...view.contentDOM.querySelectorAll('.om-wikilink')].map((e) => e.textContent)).toEqual(['[[Plan#Goals|the plan]]']);
    expect([...view.contentDOM.querySelectorAll('.om-tag')].map((e) => e.textContent)).toEqual(['#Work/x']);
  });

  it('open with Cmd or Ctrl and a click, and a plain click only sets the cursor', () => {
    editor('[[Plan#Goals]] #Work\n');
    press('.om-wikilink', false);
    expect(hooks.follow).not.toHaveBeenCalled();
    expect(press('.om-wikilink', true)).toBe(false); // handled
    expect(hooks.follow).toHaveBeenCalledWith('Plan', 'Goals');
    press('.om-tag', true);
    expect(hooks.openTag).toHaveBeenCalledWith('work');
  });
});

describe('completion', () => {
  const complete = async (doc: string, position = doc.length) => {
    editor(doc);
    const [source] = view.state.languageDataAt<(c: CompletionContext) => Promise<unknown>>('autocomplete', 0);
    void source; // the override replaces the language's own sources
    const { startCompletion, currentCompletions } = await import('@codemirror/autocomplete');
    view.dispatch({ selection: { anchor: position } });
    startCompletion(view);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return currentCompletions(view.state).map((c) => [c.label, c.apply]);
  };

  it('offers notes after [[ and closes the link once', async () => {
    expect(await complete('see [[lau')).toEqual([['Launch plan', 'Launch plan]]']]);
    view.destroy();
    expect(await complete('see [[lau]]', 9)).toEqual([['Launch plan', 'Launch plan']]);
  });

  it('offers tags after # and nothing in code', async () => {
    expect((await complete('#wor')).map(([label]) => label)).toEqual(['work', 'work/launch']);
    view.destroy();
    expect(await complete('`#wor`', 5)).toEqual([]);
    expect((await complete('fly :rocket'))[0]).toEqual(['🚀 rocket', '🚀']);
    expect((await complete(':smil')).map(([label]) => label)).toContain('😄 smile');
    for (const text of ['at 10:30', 'note: x', 'a :s', '::rocket', ':nosuchname']) expect(await complete(text)).toEqual([]);
  });
});
