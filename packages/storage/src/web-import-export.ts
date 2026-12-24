import type { DocumentRef, TreeEntry, TreeStorageProvider } from './types.js';

/**
 * Import and export over a tree provider (onemark-g61.6). This is the
 * Safari fallback route — no File System Access API, so files enter the
 * OPFS app tree through an import and leave through an export — and the
 * general single-file route on every browser (drag-and-drop, a file input,
 * a download).
 *
 * Both helpers sit ON the `TreeStorageProvider` seam, so hostile names hit
 * the path validator inside the provider and fail closed.
 */

/** The slice of a browser `File` this module needs; tests fabricate it. */
export interface ImportFile {
  /** The base name (a browser `File.name` is always a single segment). */
  name: string;
  text(): Promise<string>;
}

/**
 * Writes `files` into the tree under `dir` (root when empty), creating the
 * folder when needed. A file already at the target path is replaced — a
 * re-import wins — and every name goes through the provider's segment
 * validator: a hostile name rejects the whole call rather than importing
 * the rest.
 */
export async function importFiles(
  tree: TreeStorageProvider,
  files: readonly ImportFile[],
  dir = '',
): Promise<TreeEntry[]> {
  if (dir !== '') await tree.createFolder(dir); // idempotent (mkdir -p)
  const entries: TreeEntry[] = [];
  for (const file of files) {
    const path = dir === '' ? file.name : `${dir}/${file.name}`;
    const content = await file.text();
    if (await exists(tree, path)) await tree.deleteToTrash(path);
    entries.push(await tree.createFile(path, content));
  }
  return entries;
}

/** Hands one document's content to the saver under its file name. */
export async function exportFile(
  tree: TreeStorageProvider,
  ref: DocumentRef,
  saver: FileSaver,
): Promise<void> {
  await saver.save(ref.name, await tree.read(ref));
}

export interface FileSaver {
  save(name: string, content: string | Uint8Array): Promise<void>;
}

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  epub: 'application/epub+zip',
  jpg: 'image/jpeg',
};

/** The browser surface `downloadSaver` touches, injected for tests. */
export interface DownloadDocument {
  createElement(tag: string): {
    href: string;
    download: string;
    click(): void;
  };
  body: { appendChild(child: unknown): unknown; removeChild(child: unknown): unknown };
}

export interface DownloadUrl {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

/**
 * The browser `FileSaver`: a temporary object-URL anchor, clicked and
 * revoked. Injectable document/URL keep it testable outside a browser;
 * production passes nothing (the real globals).
 */
export function downloadSaver(
  doc: DownloadDocument = document,
  url: DownloadUrl = URL,
): FileSaver {
  return {
    async save(name: string, content: string | Uint8Array): Promise<void> {
      const objectUrl = url.createObjectURL(new Blob([content as BlobPart], { type: TYPES[name.split('.').pop() ?? ''] ?? 'text/markdown' }));
      const anchor = doc.createElement('a');
      anchor.href = objectUrl;
      anchor.download = name;
      doc.body.appendChild(anchor);
      anchor.click();
      doc.body.removeChild(anchor);
      url.revokeObjectURL(objectUrl);
    },
  };
}

async function exists(tree: TreeStorageProvider, path: string): Promise<boolean> {
  try {
    await tree.stat(path);
    return true;
  } catch {
    return false;
  }
}
