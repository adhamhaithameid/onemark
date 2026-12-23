/**
 * Autosave for the open tabs (onemark-b97, PRD v2 Writing): one
 * AutosaveController per tab, so one document never has two writes at once.
 *
 * The tab's text is compared by identity, never by content: `edited` holds
 * the editor text object of the last change. A write that lands moves the
 * tab forward only while that object is still the current one. So a write
 * never marks newer text clean, and never touches a tab that moved on to
 * another document.
 *
 * Loading text into a tab calls `forget`: the loaded text is on disk
 * already, and its change would otherwise start a quiet period.
 */

import { AutosaveController } from '@onemark/storage';
import type { StorageProvider } from '@onemark/storage';

import { toFile } from './file-format.js';
import type { SaveState, Tab } from './types.js';

/** PRD v2: at most one second of typing is at risk when the app dies. */
export const AUTOSAVE_INTERVAL_MS = 1000;
/** The wait after a failed save; it doubles up to a minute. */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 60_000;

export interface TabAutosave {
  /** The text of the tab changed. */
  touch(tab: Tab): void;
  /** The tab shows another document, or closes: its quiet period ends. */
  forget(tab: Tab): void;
  /** Writes the tab now. Rejects when the write failed. */
  saveNow(tab: Tab): Promise<void>;
  /** Writes every changed tab that has a document. Resolves false when one write failed. */
  flushAll(): Promise<boolean>;
  enabled(): boolean;
  /**
   * On: each changed tab starts its quiet period. Off: the quiet periods
   * end. A write in flight lands, and `saveNow` still writes.
   */
  setEnabled(on: boolean): void;
  /** Ends every quiet period. A write in flight changes nothing afterwards. */
  dispose(): void;
}

/** The write queue of one tab. `live` turns false when the tab forgets it. */
interface Saver {
  controller: AutosaveController;
  live: boolean;
  failures: number;
  retry?: ReturnType<typeof setTimeout>;
}

export function createTabAutosave(options: {
  storage: StorageProvider;
  intervalMs?: number;
  enabled: boolean;
  tabs(): readonly Tab[];
  /** A save found a newer file. */
  onConflict?(): void;
  /** The tab list changed (dirty marker, save state). */
  onChange(): void;
}): TabAutosave {
  const intervalMs = options.intervalMs ?? AUTOSAVE_INTERVAL_MS;
  const savers = new Map<Tab, Saver>();
  /** The editor text object of each tab's last change. */
  const edited = new WeakMap<Tab, object>();
  let enabled = options.enabled;
  let disposed = false;

  function setState(tab: Tab, state: SaveState): boolean {
    if (tab.saveState === state) return false;
    tab.saveState = state;
    return true;
  }

  function show(tab: Tab, state: SaveState): void {
    if (!disposed && setState(tab, state)) options.onChange();
  }

  function textOf(tab: Tab): string {
    return tab.view.state.doc.toString();
  }

  function saverFor(tab: Tab): Saver {
    const existing = savers.get(tab);
    if (existing) return existing;
    const saver: Saver = {
      live: true,
      failures: 0,
      controller: new AutosaveController({
        write: async (content) => {
          const target = tab.ref;
          if (!target) throw new Error('autosave: the tab has no document');
          const written = edited.get(tab);
          const file = toFile(content, tab.format);
          // Another window or program can have saved this note meanwhile. Its
          // text must not vanish: the user decides (`syncWithDisk`).
          const disk = await options.storage.read(target).catch(() => undefined);
          if (disk !== undefined && disk !== tab.diskText && disk !== file) {
            options.onConflict?.();
            throw new Error('the file changed on disk');
          }
          // The path, never the bare name: a name alone would write
          // `docs/README.md` over the README.md at the root.
          const { ref } = await options.storage.put({ name: target.path, content: file });
          tab.diskText = file;
          // The tab moved on while this write ran (newer text, another
          // document, a destroyed workspace): it stays as it is.
          if (!saver.live || edited.get(tab) !== written) return;
          tab.ref = ref;
          tab.dirty = false;
        },
        intervalMs,
        // Typing that never pauses still writes once per interval.
        maxWaitMs: intervalMs,
        onState: (state) => {
          if (!saver.live) return;
          // A write that landed while newer text waits did not save that text.
          const settled = state === 'saved' && tab.dirty ? 'pending' : state;
          // Not on 'saving': the count of failures must live through the next try.
          if (state !== 'saving') retry(tab, saver, state === 'failed');
          show(tab, enabled ? settled : 'idle');
        },
      }),
    };
    savers.set(tab, saver);
    return saver;
  }

  /** A full disk or a lost drive can come back: try again, less and less often. */
  function retry(tab: Tab, saver: Saver, failed: boolean): void {
    clearTimeout(saver.retry);
    saver.failures = failed ? saver.failures + 1 : 0;
    if (!failed || !enabled) return;
    const wait = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (saver.failures - 1));
    saver.retry = setTimeout(() => {
      if (saver.live && enabled && !disposed && tab.dirty) saver.controller.schedule(textOf(tab));
    }, wait);
  }

  function touch(tab: Tab): void {
    edited.set(tab, tab.view.state.doc);
    if (!enabled || disposed || !tab.ref) {
      show(tab, 'idle');
      return;
    }
    show(tab, 'pending');
    saverFor(tab).controller.schedule(textOf(tab));
  }

  function forget(tab: Tab): void {
    const saver = savers.get(tab);
    if (saver) {
      savers.delete(tab);
      saver.live = false;
      clearTimeout(saver.retry);
      saver.controller.dispose();
    }
    // Silent: the caller reports the tab change that caused this.
    setState(tab, 'idle');
  }

  function saveNow(tab: Tab): Promise<void> {
    if (!tab.ref) return Promise.reject(new Error('save: the tab has no document'));
    edited.set(tab, tab.view.state.doc);
    return saverFor(tab).controller.saveNow(textOf(tab));
  }

  async function flushAll(): Promise<boolean> {
    if (!enabled) return true;
    const dirty = options.tabs().filter((tab) => tab.dirty && tab.ref);
    const results = await Promise.all(dirty.map((tab) => saveNow(tab).then(() => true, () => false)));
    return results.every(Boolean);
  }

  function setEnabled(on: boolean): void {
    if (on === enabled) return;
    enabled = on;
    for (const saver of savers.values()) saver.controller.cancel();
    let changed = false;
    for (const tab of options.tabs()) {
      // A tab that waited for autosave starts its quiet period now.
      if (on && tab.dirty && tab.ref) touch(tab);
      else if (!on && tab.saveState !== 'idle' && tab.saveState !== 'saving') {
        changed = setState(tab, 'idle') || changed;
      }
    }
    if (changed) options.onChange();
  }

  function dispose(): void {
    disposed = true;
    for (const saver of savers.values()) {
      saver.live = false;
      clearTimeout(saver.retry);
      saver.controller.dispose();
    }
    savers.clear();
  }

  return {
    touch,
    forget,
    saveNow,
    flushAll,
    enabled: () => enabled,
    setEnabled,
    dispose,
  };
}
