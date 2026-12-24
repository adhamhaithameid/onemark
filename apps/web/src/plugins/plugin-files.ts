/** What a plugin is on disk: `manifest.json`, `main.js` and maybe `data.json`. */

/** What a plugin may do with the notes of one library. */
export type Grant = 'read' | 'write';

export interface Manifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
}

export interface StoredPlugin {
  manifest: Manifest;
  code: string;
  /** The settings of the plugin, as JSON. */
  data: string | null;
  /** The libraries where the user turned it on, and what it may do there. */
  grants: Record<string, Grant[]>;
}

const MAX_CODE = 8 * 1024 * 1024;
export const MAX_DATA = 1024 * 1024;

export function parseManifest(text: string): Manifest {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch {
    throw new Error('manifest.json is not valid');
  }
  const field = (name: string, limit: number): string => (typeof value?.[name] === 'string' ? value[name].slice(0, limit) : '');
  const id = field('id', 100);
  if (!/^[a-z0-9][a-z0-9_.-]*$/i.test(id)) throw new Error('manifest.json has no usable id');
  return {
    id,
    // One line: the name stands in questions to the user.
    name: field('name', 60).replace(/\s+/g, ' ').trim() || id,
    version: field('version', 30),
    author: field('author', 60),
    description: field('description', 300),
  };
}

/** Reads the files that the user chose. */
export async function readPlugin(files: Iterable<File>): Promise<StoredPlugin> {
  const named = new Map([...files].map((file) => [file.name.toLowerCase(), file]));
  const [manifest, main] = [named.get('manifest.json'), named.get('main.js')];
  if (!manifest || !main) throw new Error('choose the files manifest.json and main.js of the plugin together');
  if (main.size > MAX_CODE) throw new Error('main.js is too big');
  const data = (await named.get('data.json')?.text()) ?? null;
  if (data !== null) {
    if (data.length > MAX_DATA) throw new Error('data.json is too big');
    try {
      JSON.parse(data);
    } catch {
      throw new Error('data.json is not valid');
    }
  }
  return { manifest: parseManifest(await manifest.text()), code: await main.text(), data, grants: {} };
}

const READS = /\b(?:getMarkdownFiles|getFiles|getAllLoadedFiles|getAbstractFileByPath|getFileByPath|getFolderByPath|cachedRead)\b|\bvault\.read\b/;
const WRITES = /\bvault\.(?:modify|append|process|create|createFolder|delete|trash)\b|\btrashFile\b/;

/**
 * What the code seems to need, for the question to the user. This is no
 * protection: code can hide its calls, and then the page refuses them.
 */
export function wantedGrants(code: string): Grant[] {
  if (WRITES.test(code)) return ['read', 'write'];
  return READS.test(code) ? ['read'] : [];
}

/** A path that a plugin may use for a new note or folder. */
export function isSafePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length <= 500 &&
    !/[\\:*?"<>|\u0000-\u001f]/.test(path) &&
    path.split('/').every((part) => part.trim() !== '' && !part.startsWith('.') && !part.endsWith('.'))
  );
}
