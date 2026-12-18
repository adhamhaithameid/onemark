import { describe, expect, it, vi } from 'vitest';
import {
  AtomicStorageProvider,
  MemoryJournalStore,
  MemoryStorage,
  TEMP_SUFFIX,
  providerSeam,
  recoverDrafts,
  resolveConflict,
  tempNameFor,
  writeAtomic,
  type AtomicSeam,
  type JournalEntry,
  type TreeStorageProvider,
} from '../src/index.js';

/**
 * Atomic writes, the recovery journal, and crash recovery (onemark-76u.5):
 * write the temp file, then rename — a crash between the two leaves a
 * journal entry that the next boot replays, so a kill -9 loses nothing up
 * to the last completed write. Every failure mode is injected.
 */

/** A seam over a string map whose every operation can be made to fail. */
function failingSeam(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const failures = new Map<string, string>(); // op name → error message (one-shot)
  const calls: string[] = [];
  const failOnce = (op: string, message: string): void => {
    failures.set(op, message);
  };
  const maybeFail = (op: string): void => {
    const error = failures.get(op);
    if (error) {
      failures.delete(op);
      throw new Error(error);
    }
  };
  const seam: AtomicSeam = {
    async write(path, content) {
      calls.push(`write:${path}`);
      maybeFail('write');
      files.set(path, content);
    },
    async read(path) {
      calls.push(`read:${path}`);
      maybeFail('read');
      return files.get(path) ?? null;
    },
    async rename(from, to) {
      calls.push(`rename:${from}->${to}`);
      maybeFail('rename');
      const content = files.get(from);
      if (content === undefined) throw new Error(`no such entry: ${from}`);
      files.delete(from);
      files.set(to, content);
    },
    async remove(path) {
      calls.push(`remove:${path}`);
      maybeFail('remove');
      files.delete(path);
    },
  };
  return { seam, files, calls, failOnce };
}

describe('writeAtomic', () => {
  it('writes the temp file, renames it over the target, and clears the journal', async () => {
    const { seam, files } = failingSeam({ 'notes.md': 'old' });
    const journal = new MemoryJournalStore();
    await writeAtomic(seam, journal, 'notes.md', 'new content');
    expect(files.get('notes.md')).toBe('new content');
    expect(files.has(tempNameFor('notes.md'))).toBe(false);
    expect(await journal.load()).toEqual([]);
  });

  it('uses a dot-suffixed sibling temp file in the same parent', () => {
    expect(tempNameFor('notes.md')).toBe(`notes.md${TEMP_SUFFIX}`);
    expect(TEMP_SUFFIX).toMatch(/^\./); // the markdown filter hides it
  });

  it('on a write failure leaves the target untouched and the entry journaled', async () => {
    const { seam, files, failOnce } = failingSeam({ 'notes.md': 'old' });
    const journal = new MemoryJournalStore();
    failOnce('write', 'disk full');
    await expect(writeAtomic(seam, journal, 'notes.md', 'new content')).rejects.toThrow('disk full');
    expect(files.get('notes.md')).toBe('old');
    const entries = await journal.load();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.target).toBe('notes.md');
    expect(entries[0]?.bytes).toBe('new content'.length);
  });

  it('on a rename failure (the kill -9 window) keeps the full temp for recovery', async () => {
    const { seam, files, failOnce } = failingSeam({ 'notes.md': 'old' });
    const journal = new MemoryJournalStore();
    failOnce('rename', 'simulated crash');
    await expect(writeAtomic(seam, journal, 'notes.md', 'new content')).rejects.toThrow('simulated crash');
    expect(files.get('notes.md')).toBe('old'); // the old version is intact
    expect(files.get(tempNameFor('notes.md'))).toBe('new content'); // the draft is intact
    expect((await journal.load())).toHaveLength(1);
  });

  it('journal entries record the byte count the temp must match', async () => {
    const { seam, failOnce } = failingSeam();
    const journal = new MemoryJournalStore();
    failOnce('rename', 'crash');
    await expect(writeAtomic(seam, journal, 'a.md', '12345')).rejects.toThrow();
    const entries = await journal.load();
    expect(entries[0]).toMatchObject({ target: 'a.md', bytes: 5 });
    expect(entries[0]?.startedAt).toBeGreaterThan(0);
  });

  it('clears a stale entry for the same target before starting a new write', async () => {
    const { seam, failOnce } = failingSeam({ 'notes.md': 'old' });
    const journal = new MemoryJournalStore();
    failOnce('rename', 'crash');
    await expect(writeAtomic(seam, journal, 'notes.md', 'v2')).rejects.toThrow();
    expect((await journal.load())).toHaveLength(1);
    // The next write succeeds and leaves exactly one cleared journal.
    await writeAtomic(seam, journal, 'notes.md', 'v3');
    expect(await journal.load()).toEqual([]);
    expect(await journal.load()).toEqual([]);
  });
});

describe('recoverDrafts', () => {
  it('replays the kill -9 window: a full temp is renamed over the missing target', async () => {
    const { seam, files } = failingSeam();
    const journal = new MemoryJournalStore();
    const entry: JournalEntry = {
      target: 'notes.md',
      temp: tempNameFor('notes.md'),
      bytes: 'recovered text'.length,
      startedAt: 1000,
    };
    files.set(entry.temp, 'recovered text');
    await journal.save([entry]);

    const result = await recoverDrafts(seam, journal);

    expect(result.recovered).toEqual(['notes.md']);
    expect(result.discarded).toEqual([]);
    expect(files.get('notes.md')).toBe('recovered text');
    expect(files.has(entry.temp)).toBe(false);
    expect(await journal.load()).toEqual([]);
  });

  it('replays the completed window: target present, temp gone — just clear', async () => {
    const { seam, files } = failingSeam({ 'notes.md': 'already renamed' });
    const journal = new MemoryJournalStore();
    await journal.save([{ target: 'notes.md', temp: tempNameFor('notes.md'), bytes: 15, startedAt: 1000 }]);

    const result = await recoverDrafts(seam, journal);

    expect(result.recovered).toEqual([]);
    expect(result.completed).toEqual(['notes.md']);
    expect(files.get('notes.md')).toBe('already renamed');
    expect(await journal.load()).toEqual([]);
  });

  it('discards a partial temp whose length does not match the journal bytes', async () => {
    const { seam, files } = failingSeam();
    const journal = new MemoryJournalStore();
    const entry: JournalEntry = { target: 'notes.md', temp: tempNameFor('notes.md'), bytes: 100, startedAt: 1000 };
    files.set(entry.temp, 'partial');
    await journal.save([entry]);

    const result = await recoverDrafts(seam, journal);

    expect(result.recovered).toEqual([]);
    expect(result.discarded).toEqual(['notes.md']);
    expect(files.has(entry.temp)).toBe(false);
    expect(await journal.load()).toEqual([]);
  });

  it('clears an entry whose temp vanished (write never started, or rename already landed)', async () => {
    const { seam, files } = failingSeam({ 'notes.md': 'old version' });
    const journal = new MemoryJournalStore();
    await journal.save([{ target: 'notes.md', temp: tempNameFor('notes.md'), bytes: 5, startedAt: 1000 }]);

    const result = await recoverDrafts(seam, journal);

    // Ambiguous by design: nothing is recoverable either way, so the entry
    // clears and the file system is left exactly as it is.
    expect(result.completed).toEqual(['notes.md']);
    expect(files.get('notes.md')).toBe('old version');
    expect(await journal.load()).toEqual([]);
  });

  it('is idempotent on an empty journal', async () => {
    const { seam } = failingSeam();
    const journal = new MemoryJournalStore();
    const result = await recoverDrafts(seam, journal);
    expect(result).toEqual({ recovered: [], discarded: [], completed: [] });
  });
});

describe('providerSeam over a real provider', () => {
  it('performs an atomic put through createFile and renamePath', async () => {
    const provider = new MemoryStorage();
    const journal = new MemoryJournalStore();
    const seam = providerSeam(provider);
    await writeAtomic(seam, journal, 'notes.md', 'atomic content');
    expect(await seam.read('notes.md')).toBe('atomic content');
    expect(await seam.read(tempNameFor('notes.md'))).toBeNull();
  });

  it('rename replaces through a capable provider and keeps the trash out of saves', async () => {
    // The desktop contract (onemark-76u.5.1, ADR-0035): a provider with a
    // POSIX replace rename serves every overwrite save, and the trash dance
    // never runs — autosave would otherwise fill the OS trash.
    const files = new Map<string, string>([['notes.md', 'v1']]);
    const calls: string[] = [];
    const provider = {
      id: 'memory' as const,
      capabilities: { canOpenFolder: false, canWrite: true, canWatch: false, canTrash: true },
      list: async () => [],
      read: async (ref: { path: string }) => {
        const content = files.get(ref.path);
        if (content === undefined) throw new Error('missing document');
        return content;
      },
      put: async () => {
        throw new Error('unused by the seam');
      },
      remove: async () => {},
      listTree: async () => [],
      stat: async (path: string) => {
        if (!files.has(path)) throw new Error('missing entry');
        return { kind: 'file' as const, path, name: path, size: 0, modifiedAt: 0 };
      },
      createFile: async (path: string, content: string) => {
        files.set(path, content);
        return { kind: 'file' as const, path, name: path, size: 0, modifiedAt: 0 };
      },
      createFolder: async () => {
        throw new Error('unused by the seam');
      },
      renamePath: async () => {
        calls.push('renamePath');
        throw new Error('the replace path must not fall back');
      },
      movePath: async () => {
        throw new Error('unused by the seam');
      },
      duplicatePath: async () => {
        throw new Error('unused by the seam');
      },
      deleteToTrash: async (path: string) => {
        calls.push(`trash:${path}`);
      },
      renameReplace: async (from: string, to: string) => {
        calls.push(`replace:${from}->${to}`);
        const content = files.get(from) ?? '';
        files.set(to, content);
        files.delete(from);
      },
    } as TreeStorageProvider;

    const seam = providerSeam(provider);
    await writeAtomic(seam, new MemoryJournalStore(), 'notes.md', 'v2');
    expect(calls).toEqual(['replace:notes.md.onemark-tmp->notes.md']);
    expect(await seam.read('notes.md')).toBe('v2');
  });

  it('recovers a draft after a simulated crash between write and rename', async () => {
    const provider = new MemoryStorage();
    const journal = new MemoryJournalStore();
    const seam = providerSeam(provider);
    const originalRename = seam.rename;
    seam.rename = async (from, to) => {
      throw new Error('simulated crash'); // one-shot: restore for the recovery
    };
    await expect(writeAtomic(seam, journal, 'notes.md', 'draft text')).rejects.toThrow('simulated crash');
    seam.rename = originalRename;

    const result = await recoverDrafts(seam, journal);
    expect(result.recovered).toEqual(['notes.md']);
    expect(await seam.read('notes.md')).toBe('draft text');
  });

  it('answers null for a missing file', async () => {
    const provider = new MemoryStorage();
    const seam = providerSeam(provider);
    expect(await seam.read('nope.md')).toBeNull();
  });
});

describe('AtomicStorageProvider', () => {
  it('keeps the v1 surface and delegates everything but put', async () => {
    const inner = new MemoryStorage();
    const provider = new AtomicStorageProvider(inner, new MemoryJournalStore());
    expect(provider.id).toBe('memory');
    expect(provider.capabilities).toEqual(inner.capabilities);
    await inner.createFile('doc.md', 'content');
    expect((await provider.list()).map((r) => r.name)).toEqual(['doc.md']);
    expect(await provider.read(await refFor(provider, 'doc.md'))).toBe('content');
    await provider.remove(await refFor(provider, 'doc.md'));
    expect(await provider.list()).toEqual([]);
  });

  it('put() is atomic: a failure inside leaves no half-written document', async () => {
    const inner = new MemoryStorage();
    const provider = new AtomicStorageProvider(inner, new MemoryJournalStore());
    await provider.put({ name: 'a.md', content: 'v1' });

    // Fail the rename once at the provider level (the kill -9 window).
    const realRenamePath = inner.renamePath.bind(inner);
    inner.renamePath = async (path: string, newName: string) => {
      inner.renamePath = realRenamePath;
      throw new Error('crash');
    };
    await expect(provider.put({ name: 'a.md', content: 'v2 bigger' })).rejects.toThrow('crash');
    // The overwrite case: the replace-rename removed the old version, then
    // the rename failed — the draft lives only in the temp plus the journal
    // (the plain-crash case with an intact old version is pinned above, in
    // the writeAtomic rename-failure test).
    expect((await provider.list()).map((r) => r.name)).toEqual(['a.md.onemark-tmp']);

    // Recovery replays the draft into place.
    const recovered = await provider.recoverDrafts();
    expect(recovered.recovered).toEqual(['a.md']);
    expect(await provider.read(await refFor(provider, 'a.md'))).toBe('v2 bigger');
  });
});

// AutosaveController has its own suite: autosave.test.ts.

describe('resolveConflict', () => {
  it('reloads a clean tab and prompts on a dirty one', () => {
    expect(resolveConflict({ dirty: false, changedOnDisk: true })).toBe('reload');
    expect(resolveConflict({ dirty: true, changedOnDisk: true })).toBe('prompt');
    expect(resolveConflict({ dirty: false, changedOnDisk: false })).toBe('none');
    expect(resolveConflict({ dirty: true, changedOnDisk: false })).toBe('none');
  });
});

async function refFor(provider: AtomicStorageProvider, name: string) {
  const all = await provider.list();
  const found = all.find((r) => r.name === name);
  if (!found) throw new Error(`no ref for ${name}`);
  return found;
}
