/**
 * The kill -9 harness child (onemark-76u.5.2): one process, two phases.
 *
 * `write` performs two REAL atomic writes through the storage package's
 * writeAtomic over a real filesystem seam and a journal that persists on
 * that filesystem — then idles so the parent can SIGKILL it inside the
 * second write. `recover` replays the journal exactly like the app boot
 * does and writes the classification to a result file.
 *
 * Run with node --experimental-strip-types; the imports reach the real
 * packages/storage source, not a copy of the protocol.
 */
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { recoverDrafts, writeAtomic, type AtomicSeam, type JournalStore } from '../../packages/storage/src/atomic.ts';

const [, , phase, workspace, outPath, burstAPath, burstBPath] = process.argv;
const inWorkspace = (path: string): string => join(workspace, path);

/** The real filesystem seam: the protocol runs against actual disk. The
 * write lands in chunks, modelling a disk that takes real time — a single
 * writeFileSync would make the mid-write kill window unobservable. */
const seam: AtomicSeam = {
  write: async (path, content) => {
    const target = inWorkspace(path);
    writeFileSync(target, '');
    const chunk = 1 << 20;
    for (let offset = 0; offset < content.length; offset += chunk) {
      writeFileSync(target, content.slice(offset, offset + chunk), { flag: 'a' });
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  },
  read: async (path) => {
    try {
      return readFileSync(inWorkspace(path), 'utf8');
    } catch {
      return null;
    }
  },
  rename: async (from, to) => {
    // A short delay models the rename's disk latency, so the parent can
    // also kill inside the second window: temp complete, rename pending.
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.HARNESS_RENAME_DELAY_MS ?? 0)));
    renameSync(inWorkspace(from), inWorkspace(to));
  },
  remove: async (path) => {
    try {
      unlinkSync(inWorkspace(path));
    } catch {
      // already gone
    }
  },
};

/** The journal persists on the same disk, so the SIGKILL cannot lose it. */
const journal: JournalStore = {
  load: async () =>
    existsSync(inWorkspace('journal.json')) ? JSON.parse(readFileSync(inWorkspace('journal.json'), 'utf8')) : [],
  save: async (entries) => {
    writeFileSync(inWorkspace('journal.json'), JSON.stringify(entries));
  },
};

if (phase === 'write') {
  const burstA = readFileSync(burstAPath ?? '', 'utf8');
  const burstB = readFileSync(burstBPath ?? '', 'utf8');
  // First write completes: burst A is durably on disk.
  await writeAtomic(seam, journal, 'note.md', burstA);
  // Second write is big enough for the parent to catch it mid-write.
  await writeAtomic(seam, journal, 'note.md', burstB);
  // Idle forever: the parent's kill -9 is the whole point.
  await new Promise(() => {});
} else if (phase === 'recover') {
  const result = await recoverDrafts(seam, journal);
  writeFileSync(outPath ?? '', JSON.stringify(result));
}
