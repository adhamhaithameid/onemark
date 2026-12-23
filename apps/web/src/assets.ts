/**
 * Asset paste (onemark-76u.7): images pasted or dropped into the editor are
 * written to an `assets/` folder next to the document and referenced with a
 * relative link; HTML on the clipboard is converted to markdown before it
 * enters the document.
 *
 * Rules from the bead: relative links, deterministic file names, no network.
 * The name is the paste timestamp plus the mime-derived extension — stable,
 * sortable, collision-free within a second for one writer, and readable in
 * GitHub after push (the acceptance is author-verified on the desktop flow).
 *
 * `platform.ts` stores the bytes; `MemoryAssetSink` is the test double.
 */

import TurndownService from 'turndown';
import type { EditorView } from '@codemirror/view';

/** Where pasted asset bytes live; returns the path the markdown references. */
export interface AssetSink {
  put(name: string, data: Uint8Array): Promise<string>;
}

/** Test double and no-persistence fallback. */
export class MemoryAssetSink implements AssetSink {
  private readonly files = new Map<string, Uint8Array>();

  async put(name: string, data: Uint8Array): Promise<string> {
    this.files.set(name, data);
    return name;
  }

  async read(name: string): Promise<Uint8Array | undefined> {
    return this.files.get(name);
  }
}

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};

/**
 * `assets/<yyyymmdd>-<hhmmss>-<slug>.<ext>` — deterministic from the paste
 * time and mime; no randomness, no content hash (a re-paste of the same
 * image at the same second is the same file, which is the honest outcome).
 */
export function assetFileName(mime: string, when: Date, slug = 'pasted'): string {
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
  const stamp =
    `${when.getFullYear()}${pad(when.getMonth() + 1)}${pad(when.getDate())}` +
    `-${pad(when.getHours())}${pad(when.getMinutes())}${pad(when.getSeconds())}`;
  const ext = EXT_BY_MIME[mime] ?? 'bin';
  return `assets/${stamp}-${slug}.${ext}`;
}

let turndown: TurndownService | undefined;

/**
 * HTML clipboard content → GFM markdown. One shared Turndown instance,
 * configured for fenced code, dash bullets and `*` emphasis. Script and
 * style elements are removed before conversion — their text content has no
 * honest markdown form and must not leak into the document.
 */
export function htmlToMarkdown(html: string): string {
  turndown ??= (() => {
    const t = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' });
    t.remove(['script', 'style', 'noscript']);
    return t;
  })();
  return turndown.turndown(html);
}

export interface PasteContent {
  /** Highest priority: a pasted or dropped image file. */
  image?: { mime: string; bytes: Uint8Array };
  /** The clipboard's text/html flavour, when present. */
  html?: string;
  /** The clipboard's text/plain flavour, when present. */
  text?: string;
  /** The paste time; defaults to now. Tests pin it. */
  when?: Date;
}

/**
 * Dispatch one clipboard event's content into the document. Images need a
 * sink — without one nothing is inserted (no broken links). HTML is
 * converted to markdown. Plain text returns false: the editor's default
 * paste path handles it.
 */
export async function pasteInto(
  view: EditorView,
  content: PasteContent,
  sink?: AssetSink,
): Promise<boolean> {
  if (content.image) {
    if (!sink) return false;
    const name = assetFileName(content.image.mime, content.when ?? new Date());
    const path = await sink.put(name, content.image.bytes);
    view.dispatch(view.state.replaceSelection(`![pasted](${path})`));
    return true;
  }
  if (content.html) {
    const md = htmlToMarkdown(content.html);
    view.dispatch(view.state.replaceSelection(md));
    return true;
  }
  return false;
}
