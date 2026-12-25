/** The folders that the library shows. */
interface Entry {
  path: string;
  kind: string;
}

const NOTE = /\.(?:md|markdown|canvas)$/i;

/**
 * Folders with notes somewhere below, and empty ones: those are new. A folder
 * of code or pictures is none of both, and a home folder holds thousands.
 */
export function noteFolders(entries: readonly Entry[]): string[] {
  const [withNotes, withFiles] = [new Set<string>(), new Set<string>()];
  for (const { path, kind } of entries) {
    if (kind === 'folder') continue;
    const isNote = NOTE.test(path);
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
      const folder = path.slice(0, at);
      if (isNote ? withNotes.has(folder) : withFiles.has(folder)) break;
      (isNote ? withNotes : withFiles).add(folder);
    }
  }
  return entries
    .filter(({ path, kind }) => kind === 'folder' && !path.split('/').includes('assets') && (withNotes.has(path) || !withFiles.has(path)))
    .map(({ path }) => path);
}
