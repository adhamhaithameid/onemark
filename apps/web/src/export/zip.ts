/** Many exported files as one: the save dialog of a phone takes one file. */
import { zipSync, type Zippable } from 'fflate';

export interface NamedFile {
  name: string;
  bytes: Uint8Array;
}

/** Notes in two folders can have one name: the later one gets a number. */
export function zipFiles(name: string, files: readonly NamedFile[]): NamedFile {
  // No prototype: a note can have the name of a method.
  const entries = Object.create(null) as Zippable;
  // Phones compare names without the case of the letters.
  const taken = new Set<string>();
  for (const file of files) {
    const dot = file.name.lastIndexOf('.');
    const [stem, kind] = [file.name.slice(0, dot), file.name.slice(dot)];
    let free = file.name;
    for (let number = 2; taken.has(free.toLowerCase()); number += 1) free = `${stem} ${number}${kind}`;
    taken.add(free.toLowerCase());
    entries[free] = file.bytes;
  }
  return { name, bytes: zipSync(entries) };
}
