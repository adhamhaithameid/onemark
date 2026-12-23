/** The notes that the user visited, for Back and Forward. */
export interface Visits {
  /** A note opened. The way forward ends, as in a browser. */
  add(path: string): void;
  /** The note one step away, or undefined at the end. */
  go(step: 1 | -1): string | undefined;
  /** A note or a folder has a new path. */
  move(from: string, to: string): void;
  forget(path: string): void;
}

const LIMIT = 200;

export function createVisits(): Visits {
  let paths: string[] = [];
  let at = -1;
  /** Two visits in a row to one note are one visit. */
  function replace(next: string[]): void {
    const kept: string[] = [];
    let position = -1;
    next.forEach((path, i) => {
      if (path !== '' && path !== kept.at(-1)) kept.push(path);
      if (i <= at) position = kept.length - 1;
    });
    paths = kept;
    at = Math.max(position, kept.length > 0 ? 0 : -1);
  }
  return {
    add(path) {
      if (paths[at] === path) return;
      paths = [...paths.slice(0, at + 1), path].slice(-LIMIT);
      at = paths.length - 1;
    },
    go(step) {
      const path = paths[at + step];
      if (path !== undefined) at += step;
      return path;
    },
    move(from, to) {
      replace(paths.map((path) => (path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path)));
    },
    forget(gone) {
      replace(paths.map((path) => (path === gone || path.startsWith(`${gone}/`) ? '' : path)));
    },
  };
}
