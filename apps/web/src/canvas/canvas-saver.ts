/** Saves a canvas a moment after each change, and never over the work of another program. */
import { serialiseCanvas, type Canvas } from './canvas-file.js';

export interface CanvasSaverHooks {
  /** The text on the disk, or undefined when the file is gone. */
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
  /** The file changed in another place. True keeps the canvas on the screen. */
  keepMine(): Promise<boolean>;
  /** Shows the other version. */
  load(text: string): void;
  failed(error: unknown): void;
}

export interface CanvasSaver {
  save(canvas: Canvas): void;
  /** Writes what waits; false when it could not. */
  flush(): Promise<boolean>;
}

const DELAY = 400;

export function createCanvasSaver(known: string, hooks: CanvasSaverHooks): CanvasSaver {
  let onDisk = known;
  let waiting: Canvas | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** One write after the other. */
  let last: Promise<boolean> = Promise.resolve(true);

  async function write(): Promise<boolean> {
    const canvas = waiting;
    if (!canvas) return true;
    waiting = undefined;
    try {
      const disk = await hooks.read();
      if (disk !== undefined && disk !== onDisk && !(await hooks.keepMine())) {
        onDisk = disk;
        waiting = undefined;
        hooks.load(disk);
        return true;
      }
      const text = serialiseCanvas(canvas);
      await hooks.write(text);
      onDisk = text;
      return true;
    } catch (error) {
      // It waits for the next change or for the end, unless a newer one does.
      waiting ??= canvas;
      hooks.failed(error);
      return false;
    }
  }
  function flush(): Promise<boolean> {
    clearTimeout(timer);
    last = last.then(write);
    return last;
  }
  return {
    save(canvas) {
      waiting = canvas;
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), DELAY);
    },
    flush,
  };
}
