#!/usr/bin/env node
/**
 * The process-level kill -9 harness (onemark-76u.5.2, MVB plan 2.2).
 *
 * Proves the atomic-write recovery invariant under a REAL SIGKILL: burst A
 * is durably on disk; burst B is caught mid-write and the process is
 * killed -9; the boot-equivalent journal replay then either recovers the
 * full temp into place or discards the partial one and keeps burst A.
 * Either way the document never corrupts and the journal ends empty.
 *
 * The chain is the storage package's own code (writeAtomic + the journal
 * + recoverDrafts) over a real filesystem; the child imports the real
 * source with node --experimental-strip-types. The desktop shell is NOT
 * part of this run — its webview is broken separately (onemark-76u.5.3);
 * `kill9.mjs` drives the shell once that is fixed.
 */

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = new URL('../..', import.meta.url).pathname;
const CHILD = join(ROOT, 'scripts/harness/kill9-child.ts');
const BURST_A = 'harness burst A marker\n';
const BURST_B = `${'harness burst B block\n'.repeat(3_000_000)}harness burst B marker\n`; // ~60 MB: a wide mid-write window

function fail(message) {
  console.error(`harness: ${message}`);
  process.exit(2);
}

function child(phase, workspace, outPath, burstAPath, burstBPath) {
  return spawn(
    process.execPath,
    [
      '--experimental-transform-types',
      '--no-warnings',
      '--import',
      join(ROOT, 'scripts/harness/ts-resolve.mjs'),
      CHILD,
      phase,
      workspace,
      outPath ?? '',
      burstAPath ?? '',
      burstBPath ?? '',
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
}

const workspace = mkdtempSync(join(tmpdir(), 'onemark-kill9-'));
const notePath = join(workspace, 'note.md');
const tempPath = join(workspace, 'note.md.onemark-tmp');
const burstAPath = join(workspace, 'burst-a.txt');
const burstBPath = join(workspace, 'burst-b.txt');
const resultPath = join(workspace, 'recover-result.json');
writeFileSync(burstAPath, BURST_A);
writeFileSync(burstBPath, BURST_B);

let exitCode = 1;
try {
  // Life one: burst A lands durably; burst B gets caught mid-write.
  const writer = child('write', workspace, '', burstAPath, burstBPath);
  const deadline = Date.now() + 30_000;
  let sawA = false;
  let killed = false;
  while (Date.now() < deadline) {
    if (!sawA && existsSync(notePath) && readFileSync(notePath, 'utf8').includes('harness burst A marker')) {
      sawA = true;
    }
    if (sawA && existsSync(tempPath)) {
      const size = statSync(tempPath).size;
      // Inside the second write: some of burst B is on disk, not all.
      if (size > 0 && size < BURST_B.length) {
        execFileSync('kill', ['-9', String(writer.pid)]);
        killed = true;
        break;
      }
    }
    await sleep(1);
  }
  if (!killed) fail('never caught burst B mid-write (the machine wrote faster than the poller)');
  console.log(`killed -9 mid-write: burst A on disk=${sawA}, temp size caught below ${BURST_B.length}`);
  try {
    execFileSync('kill', ['-9', String(writer.pid)]);
  } catch {
    // already dead
  }

  // Give the OS a beat, then run the boot-equivalent journal replay.
  await sleep(300);
  const recoveror = child('recover', workspace, resultPath);
  await new Promise((resolve, reject) => {
    recoveror.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`recover exited ${code}`))));
  });
  const result = JSON.parse(readFileSync(resultPath, 'utf8'));
  const after = readFileSync(notePath, 'utf8');
  const journal = existsSync(join(workspace, 'journal.json'))
    ? readFileSync(join(workspace, 'journal.json'), 'utf8')
    : '[]';

  const noteIntact = after === BURST_A || after === BURST_B;
  const recoveredB = result.recovered.length === 1 && after === BURST_B;
  const discardedB = result.discarded.length === 1 && after === BURST_A;
  console.log(`recovery classification: recovered=${JSON.stringify(result.recovered)} discarded=${JSON.stringify(result.discarded)} completed=${JSON.stringify(result.completed)}`);
  console.log(`document after the round trip: ${after === BURST_A ? 'burst A (the old version kept)' : after === BURST_B ? 'burst B (the draft recovered)' : 'CORRUPT'}`);
  console.log(`journal after the replay: ${journal.trim() === '[]' ? 'empty' : `NOT EMPTY: ${journal.slice(0, 120)}`}`);
  console.log(`temp file left: ${existsSync(tempPath) ? 'YES (bad)' : 'no'}`);
  exitCode = noteIntact && (recoveredB || discardedB) && journal.trim() === '[]' && !existsSync(tempPath) ? 0 : 1;
} finally {
  rmSync(workspace, { recursive: true, force: true });
}

// Scenario two: the kill lands in the second window — temp fully written,
// rename pending. Recovery must rename the draft into place.
try {
  const ws = mkdtempSync(join(tmpdir(), 'onemark-kill9-2-'));
  const note = join(ws, 'note.md');
  const temp = join(ws, 'note.md.onemark-tmp');
  const burstAPath = join(ws, 'burst-a.txt');
  const burstBPath = join(ws, 'burst-b.txt');
  const resultPath = join(ws, 'recover-result.json');
  writeFileSync(burstAPath, BURST_A);
  writeFileSync(burstBPath, BURST_B);

  process.env.HARNESS_RENAME_DELAY_MS = '400';
  const writer = child('write', ws, '', burstAPath, burstBPath);
  const deadline = Date.now() + 60_000;
  let killed = false;
  while (Date.now() < deadline) {
    if (existsSync(temp)) {
      let size = 0;
      try {
        size = statSync(temp).size;
      } catch {
        // mid-write race: keep polling
      }
      // The temp is complete; the rename is still pending.
      if (size === BURST_B.length) {
        execFileSync('kill', ['-9', String(writer.pid)]);
        killed = true;
        break;
      }
    }
    await sleep(1);
  }
  if (!killed) fail('never caught the complete temp before the rename');
  console.log('killed -9 after the temp completed, before the rename');
  try {
    execFileSync('kill', ['-9', String(writer.pid)]);
  } catch {
    // already dead
  }

  await sleep(300);
  const recoveror = child('recover', ws, resultPath);
  await new Promise((resolve, reject) => {
    recoveror.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`recover exited ${code}`))));
  });
  const result = JSON.parse(readFileSync(resultPath, 'utf8'));
  const after = readFileSync(note, 'utf8');
  const recoveredB = result.recovered.length === 1 && after === BURST_B;
  console.log(`recovery classification: recovered=${JSON.stringify(result.recovered)} discarded=${JSON.stringify(result.discarded)}`);
  console.log(`document after the round trip: ${after === BURST_B ? 'burst B (the draft recovered)' : after === BURST_A ? 'burst A' : 'CORRUPT'}`);
  exitCode = exitCode === 0 && recoveredB ? 0 : 1;
} finally {
  rmSync(workspace, { recursive: true, force: true });
  rmSync(`${workspace}2`, { recursive: true, force: true });
}
process.exit(exitCode);
