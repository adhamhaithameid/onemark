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
 * Storage: the sink interface is satisfied per platform. `MemoryAssetSink`
 * is the test double and the no-persistence fallback; `OpfsAssetSink` writes
 * a real `assets/` directory through the browser's OPFS API, typed by local
 * structural interfaces (the same pattern packages/storage uses — nothing in
 * that package changed). Desktop (Tauri) writes into the opened folder via
 * the folder adapter; that wiring ships with the desktop shell (unverified
 * here, reported in the bead notes).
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

/** Local structural views of the OPFS surface (browser API; no package changed). */
interface OpfsDirLike {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<OpfsDirLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    createWritable(options?: { keepExistingData?: boolean }): Promise<{
      write(data: string | BufferSource | Blob): Promise<void>;
      close(): Promise<void>;
    }>;
  }>;
}

/** Writes pasted assets into a real `assets/` directory in OPFS. */
export class OpfsAssetSink implements AssetSink {
  private readonly dir: Promise<OpfsDirLike>;

  constructor(root?: OpfsDirLike) {
    // The root comes from navigator.storage.getDirectory() in the browser.
    this.dir = root
      ? Promise.resolve(root)
      : (navigator.storage.getDirectory() as unknown as Promise<OpfsDirLike>).then((r) =>
          r.getDirectoryHandle('assets', { create: true }),
        );
  }

  async put(name: string, data: Uint8Array): Promise<string> {
    // `name` is `assets/<file>`; the sink lives INSIDE the assets dir.
    const file = name.replace(/^assets\//, '');
    const dir = await this.dir;
    const handle = await dir.getFileHandle(file, { create: true });
    const writable = await handle.createWritable();
    // The structural write surface takes BufferSource; a Uint8Array view
    // over a plain ArrayBuffer satisfies it, and the boundary is ours.
    await writable.write(data as unknown as BufferSource);
    await writable.close();
    return name;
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
    const pos = view.state.selection.main.head;
    const insert = `![pasted](${path})`;
    view.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length } });
    return true;
  }
  if (content.html) {
    const md = htmlToMarkdown(content.html);
    const pos = view.state.selection.main.head;
    view.dispatch({ changes: { from: pos, insert: md }, selection: { anchor: pos + md.length } });
    return true;
  }
  return false;
}
