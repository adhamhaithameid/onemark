// @vitest-environment jsdom
/** What a paste into the editor does, through the real event. */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MemoryAssetSink } from '../src/assets.js';
import { editingExtensions } from '../src/editing.js';

let view: EditorView;
afterEach(() => view.destroy());

function editor(doc: string, from: number, to = from): void {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, selection: { anchor: from, head: to }, extensions: editingExtensions(new MemoryAssetSink()) }),
  });
}
function paste(data: Record<string, string>, file?: File): void {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.assign(event, {
    clipboardData: {
      items: file ? [{ kind: 'string', type: 'text/plain' }, { kind: 'file', type: file.type, getAsFile: () => file }] : [],
      getData: (type: string) => data[type] ?? '',
    },
  });
  view.contentDOM.dispatchEvent(event);
}
const text = (): string => view.state.doc.toString();

describe('paste', () => {
  it('a URL over selected text makes a link, as GitHub does', () => {
    editor('see docs here', 4, 8);
    paste({ 'text/plain': 'https://x.dev/a' });
    expect(text()).toBe('see [docs](https://x.dev/a) here');
  });

  it('HTML becomes Markdown and replaces the selection', async () => {
    editor('old text', 0, 3);
    paste({ 'text/html': '<b>new</b>', 'text/plain': 'new' });
    await vi.waitFor(() => expect(text()).toBe('**new** text'));
  });

  it('an image becomes a file next to the note, in place of the selection', async () => {
    editor('AB', 0, 1);
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    file.arrayBuffer ??= async () => new Uint8Array([1]).buffer;
    paste({}, file);
    await vi.waitFor(() => expect(text()).toMatch(/^!\[pasted\]\(assets\/[\d-]+-pasted\.png\)B$/));
  });
});
