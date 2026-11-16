import { defaultKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';

import { liveView, liveViewTheme, type RevealScope } from './liveView.js';

const DOC = `---
title: Spike
---

# Live view spike

Plain text with **bold**, *italic*, \`inline code\`, ~~strike~~ and a [link](https://example.com).

## Reference links

See [the spec][gfm] but not [WIP] (no definition, raw markers stay).

> A quote with **bold** inside

- [x] task done
- [ ] task open

[gfm]: https://github.github.com/gfm/
`;

const live = new Compartment();
const view = new EditorView({
  parent: document.getElementById('ed')!,
  doc: DOC,
  // keymap matches the real editor (apps/web/src/workspace.ts): without it,
  // arrow keys bypass the CodeMirror commands that consult atomicRanges.
  extensions: [markdown({ base: markdownLanguage }), EditorView.lineWrapping, keymap.of(defaultKeymap), liveViewTheme, live.of(liveView('element'))],
});
(window as unknown as { view: EditorView }).view = view;

document.getElementById('scope')!.addEventListener('change', (e) => {
  view.dispatch({ effects: live.reconfigure(liveView((e.target as HTMLSelectElement).value as RevealScope)) });
});
let raw = false;
document.getElementById('raw')!.addEventListener('click', () => {
  raw = !raw;
  view.dispatch({ effects: live.reconfigure(raw ? [] : liveView('element')) });
});
