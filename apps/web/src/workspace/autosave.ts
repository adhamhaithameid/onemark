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

import type { SaveState, Tab } from './types.js';

/** PRD v2: at most one second of typing is at risk when the app dies. */
export const AUTOSAVE_INTERVAL_MS = 1000;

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
}

export function createTabAutosave(options: {
  storage: StorageProvider;
  intervalMs?: number;
  enabled: boolean;
  tabs(): readonly Tab[];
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
    let saver: Saver;
    saver = {
      live: true,
      controller: new AutosaveController({
        write: async (content) => {
          const target = tab.ref;
          if (!target) throw new Error('autosave: the tab has no document');
          const written = edited.get(tab);
          // The path, never the bare name: a name alone would write
          // `docs/README.md` over the README.md at the root.
          const { ref } = await options.storage.put({ name: target.path, content });
          tab.diskText = content;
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
          show(tab, enabled ? settled : 'idle');
        },
      }),
    };
    savers.set(tab, saver);
    return saver;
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
