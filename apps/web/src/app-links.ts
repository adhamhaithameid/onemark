/**
 * Links that start an action from outside: `onemark://quick-note?text=…`.
 * Apple's Shortcuts app opens them, so a shortcut and Siri can use OneMark.
 * The web app takes the same actions from its address: `?do=quick-note`.
 *
 * Any program and any web page can send a link. So a link can add a note or
 * show one, and it can never change, delete or send one.
 */
import { QUICK_COLOURS, type QuickColour } from './quick-notes.js';

export type AppLink =
  | { do: 'quick-note'; text: string; colour?: QuickColour }
  | { do: 'open'; path: string }
  | { do: 'daily' | 'new' | 'quick-notes' };

const MOST_TEXT = 20_000;

function read(action: string, values: URLSearchParams): AppLink | undefined {
  switch (action) {
    case 'quick-note': {
      const colour = QUICK_COLOURS.find((name) => name === (values.get('color') ?? values.get('colour')));
      // Only the controls that a text has: a new line and a tab.
      const text = (values.get('text') ?? '').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').slice(0, MOST_TEXT);
      return { do: 'quick-note', text, ...(colour ? { colour } : {}) };
    }
    case 'open': {
      const path = values.get('note') ?? '';
      return path === '' ? undefined : { do: 'open', path };
    }
    case 'daily': case 'new': case 'quick-notes': return { do: action };
    default: return undefined;
  }
}

/** The action of an `onemark://` link, or undefined when it is not one. */
export function readAppLink(url: string): AppLink | undefined {
  // Not `new URL`: the browsers disagree about the host of an unknown scheme.
  const parts = /^onemark:\/{0,2}([a-z-]+)\/?(?:\?([^#]*))?(?:#.*)?$/i.exec(url.trim());
  return parts ? read((parts[1] as string).toLowerCase(), new URLSearchParams(parts[2] ?? '')) : undefined;
}

/** The action in the address of the web app. */
export function readPageLink(search: string): AppLink | undefined {
  const values = new URLSearchParams(search);
  return read(values.get('do') ?? '', values);
}
