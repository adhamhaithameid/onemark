#!/usr/bin/env node
/**
 * The kill -9 harness (onemark-76u.5.2, MVB plan 2.2) — fully headless.
 *
 * The app runs with a HIDDEN window (ONEMARK_E2E) and drives its own
 * scenario: life one opens the harness file, sets editor text to burst A,
 * lets autosave land it, appends burst B inside the quiet period, and
 * writes the `ready-for-kill` marker. The outer script kill -9s at that
 * marker, relaunches (the boot replays the journal), and the app writes a
 * `result` marker with the tab text and the file text. Burst A must be in
 * the file after the round trip; burst B's outcome is logged, since it
 * falls inside the 1 s allowance. Only burst A decides the exit code.
 *
 * The app runs from the bundle that `pnpm tauri build` produces — the same
 * artifact a user gets. A bare binary or a hidden window does not run the
 * webview's scripts; the real bundle does, and the harness parks the
 * window in a screen corner through the ONEMARK_E2E branch in the shell.
 *
 * Requirements: `pnpm --filter @onemark/web build && pnpm tauri build`
 * (the CLI ships through cargo-tauri) and no OneMark instance running.
 * App data moves aside for the run and is restored afterwards.
 */

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = new URL('../..', import.meta.url).pathname;
const BIN = join(
  ROOT,
  'src-tauri/target/release/bundle/macos/OneMark.app/Contents/MacOS/onemark-shell',
);
const APP_ID = 'com.adhamhaithameid.onemark';
const APP_DATA_DIRS = [
  join(process.env.HOME ?? '', 'Library', 'WebKit', APP_ID),
  join(process.env.HOME ?? '', 'Library', 'Application Support', APP_ID),
];
const MARKER = 'harness-boot.json';
const BURST_A = 'harness burst A marker';
const BURST_B = 'harness burst B marker';

function fail(message) {
  console.error(`harness: ${message}`);
  process.exit(2);
}

if (!existsSync(BIN)) {
  fail('the app bundle is missing — run: pnpm --filter @onemark/web build && pnpm tauri build');
}
try {
  if (execFileSync('pgrep', ['-f', 'onemark-shell'], { encoding: 'utf8' }).trim()) {
    fail('a OneMark instance is already running');
  }
} catch {
  // pgrep exits 1 on no match: that is the good case.
}

function readMarker(appDataDir) {
  const path = join(appDataDir, MARKER);
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

async function waitForMarker(appDataDir, phase, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const marker = readMarker(appDataDir);
    if (marker?.phase === phase) return marker;
    await sleep(200);
  }
  const last = readMarker(appDataDir);
  fail(`the marker never reached "${phase}" — last: ${JSON.stringify(last)}`);
}

const backups = [];
for (const dir of APP_DATA_DIRS) {
  if (existsSync(dir)) {
    const backup = `${dir}.harness-backup`;
    renameSync(dir, backup);
    backups.push([backup, dir]);
  }
}

const workspace = mkdtempSync(join(tmpdir(), 'onemark-kill9-'));
writeFileSync(join(workspace, 'note.md'), '# kill9 seed\n\nseed line\n');
// The corner-parked window is on screen, so App Nap should not apply;
// the opt-out stays as insurance for the parked window's timers.
const defaultsDomain = APP_ID;
execFileSync('defaults', ['write', defaultsDomain, 'NSAppSleepDisabled', '-bool', 'YES']);

let app;
let exitCode = 1;
try {
  const launch = (phase) =>
    spawn(BIN, [], {
      cwd: ROOT,
      stdio: 'ignore',
      detached: true,
      env: {
        ...process.env,
        ONEMARK_E2E: '1',
        ONEMARK_E2E_FOLDER: workspace,
        ONEMARK_E2E_MODE: 'notes',
        ONEMARK_E2E_OPEN_FILE: 'note.md',
        ONEMARK_E2E_PHASE: phase,
      },
    });

  const appDataDir = APP_DATA_DIRS[1];

  // Life one: the app types both bursts and reports ready. The file is a
  // second channel: if burst A lands on disk but the marker never does,
  // only the marker write is broken.
  rmSync(join(appDataDir, MARKER), { force: true });
  app = launch('ready');
  const notePath = join(workspace, 'note.md');
  {
    const deadline = Date.now() + 60_000;
    let markerHit = false;
    let fileHit = false;
    while (Date.now() < deadline) {
      const marker = readMarker(appDataDir);
      if (marker?.phase === 'ready-for-kill') { markerHit = true; break; }
      try {
        if (readFileSync(notePath, 'utf8').includes(BURST_A)) fileHit = true;
      } catch {
        // unreadable mid-write: keep polling
      }
      if (fileHit && Date.now() > deadline - 55_000) break; // give the marker a grace period
      await sleep(200);
    }
    console.log(`life one: marker=${markerHit ? 'hit' : 'missed'} fileChannel=${fileHit ? 'burst-A-on-disk' : 'no'}`);
    if (!markerHit && !fileHit) fail('neither the marker nor the file ever showed burst A');
    if (markerHit) await sleep(300); // let burst B land in the editor first
  }

  // Kill -9 inside the quiet period: burst B is unsaved.
  const pid = app.pid;
  app = undefined;
  execFileSync('kill', ['-9', String(pid)]);
  await sleep(500);

  // Life two: the boot replays the journal, then the app reports both.
  app = launch('assert');
  const result = await waitForMarker(appDataDir, 'result', 60_000);
  const fileText = String(result.fileText ?? '');
  const tabText = String(result.tabText ?? '');
  const hasAFile = fileText.includes(BURST_A);
  const hasBFile = fileText.includes(BURST_B);
  const hasATab = tabText.includes(BURST_A);
  console.log(`burst A in the file after the round trip: ${hasAFile ? 'PRESENT' : 'MISSING'}`);
  console.log(`burst A in the reopened tab: ${hasATab ? 'PRESENT' : 'MISSING'}`);
  console.log(
    `burst B (inside the quiet period): ${hasBFile ? 'PRESENT (journal replayed)' : 'absent (within the 1 s allowance)'}`,
  );
  exitCode = hasAFile && hasATab ? 0 : 1;
} finally {
  if (app) {
    try {
      execFileSync('kill', ['-9', String(app.pid)]);
    } catch {
      // already gone
    }
  }
  for (const dir of APP_DATA_DIRS) {
    const markerPath = join(dir, MARKER);
    if (existsSync(markerPath)) {
      try {
        console.log(`marker at ${dir}: ${readFileSync(markerPath, 'utf8').slice(0, 400)}`);
      } catch {
        // unreadable: the summary above is enough
      }
    }
  }
  for (const [backup, dir] of backups.reverse()) {
    rmSync(dir, { recursive: true, force: true });
    renameSync(backup, dir);
  }
  rmSync(workspace, { recursive: true, force: true });
  try {
    execFileSync('defaults', ['delete', defaultsDomain, 'NSAppSleepDisabled']);
  } catch {
    // the key may not exist
  }
}
process.exit(exitCode);
