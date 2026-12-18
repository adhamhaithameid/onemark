#!/usr/bin/env node
/**
 * The kill -9 harness (onemark-76u.5.2, MVB plan 2.2).
 *
 * Proves the PRD v2 crash claim on the desktop build: "after kill -9 the
 * app recovers all text typed up to 1 s before the kill".
 *
 * The run: launch the real app (vite dev + the debug binary) into a
 * throwaway workspace through the ONEMARK_E2E_* overrides, type burst A
 * through AppleScript, let autosave land it, type burst B, and kill -9
 * inside the quiet period. Relaunch and read the file: burst A must be
 * there (it was written); burst B may land through the journal replay or
 * fall inside the 1 s allowance — the harness logs which, and only burst A
 * decides the exit code.
 *
 * Requirements: the debug binary built (`pnpm --filter @onemark/web build;
 * (cd src-tauri && cargo build)`), the accessibility permission for the
 * driving terminal, no OneMark debug instance running, port 5173 free.
 * The harness moves the app-data directories aside for the run and
 * restores them byte-identical afterwards.
 */

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = new URL('../..', import.meta.url).pathname;
const BIN = join(ROOT, 'src-tauri/target/debug/onemark-shell');
const VITE_PORT = 5173;
const APP_ID = 'com.adhamhaithameid.onemark';
const APP_DATA_DIRS = [
  join(process.env.HOME ?? '', 'Library', 'WebKit', APP_ID),
  join(process.env.HOME ?? '', 'Library', 'Application Support', APP_ID),
];
const BURST_A = 'harness burst A marker';
const BURST_B = 'harness burst B marker';
const osascript = (script) => execFileSync('osascript', ['-e', script], { encoding: 'utf8' });

function fail(message) {
  console.error(`harness: ${message}`);
  process.exit(2);
}

if (!existsSync(BIN)) {
  fail('the debug binary is missing — run: pnpm --filter @onemark/web build && (cd src-tauri && cargo build)');
}
try {
  if (execFileSync('pgrep', ['-f', 'target/debug/onemark-shell'], { encoding: 'utf8' }).trim()) {
    fail('a debug OneMark instance is already running');
  }
} catch {
  // pgrep exits 1 on no match: that is the good case.
}

function waitForPort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error(`port ${port} never opened`));
        else setTimeout(attempt, 300);
      });
    };
    attempt();
  });
}

async function waitForWindow(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      osascript('tell application "System Events" to exists process "onemark-shell"');
      if (osascript('tell application "System Events" to exists process "onemark-shell"').trim() === 'true') return;
    } catch {
      // retry until the deadline
    }
    await sleep(400);
  }
  fail('the app window never appeared');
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

let vite;
let app;
let exitCode = 1;
try {
  vite = spawn('corepack', ['pnpm', '--filter', '@onemark/web', 'dev', '--port', String(VITE_PORT)], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: true,
  });
  await waitForPort(VITE_PORT, 60_000);

  const launch = () =>
    spawn(BIN, [], {
      cwd: ROOT,
      stdio: 'ignore',
      detached: true,
      env: {
        ...process.env,
        ONEMARK_E2E_FOLDER: workspace,
        ONEMARK_E2E_MODE: 'notes',
        ONEMARK_E2E_OPEN_FILE: 'note.md',
      },
    });

  // First life: open, type burst A, let autosave land it, type burst B, kill.
  app = launch();
  await waitForWindow(60_000);
  await sleep(2_500); // boot: engine, tree, the document, editor focus
  await osascript('tell application "System Events" to set frontmost of process "onemark-shell" to true');
  await sleep(500);
  await osascript(`tell application "System Events" to keystroke "${BURST_A}"`);
  await sleep(1_600); // the 1 s quiet period plus the write
  await osascript(`tell application "System Events" to keystroke "${BURST_B}"`);
  await sleep(250); // inside the quiet period: burst B is unsaved
  execFileSync('kill', ['-9', String(app.pid)]);
  await sleep(800);

  // Second life: the boot replays the journal, then we read the file.
  app = launch();
  await waitForWindow(60_000);
  await sleep(3_000);
  const after = readFileSync(join(workspace, 'note.md'), 'utf8');
  const hasA = after.includes(BURST_A);
  const hasB = after.includes(BURST_B);
  console.log(`burst A (written before the kill): ${hasA ? 'PRESENT' : 'MISSING'}`);
  console.log(
    `burst B (inside the quiet period): ${hasB ? 'PRESENT (journal replayed)' : 'absent (within the 1 s allowance)'}`,
  );
  exitCode = hasA ? 0 : 1;
} finally {
  if (app) {
    try {
      execFileSync('kill', ['-9', String(app.pid)]);
    } catch {
      // already gone
    }
  }
  if (vite?.pid) {
    try {
      process.kill(-vite.pid, 'SIGKILL');
    } catch {
      vite.kill('SIGKILL');
    }
  }
  for (const [backup, dir] of backups.reverse()) {
    rmSync(dir, { recursive: true, force: true });
    renameSync(backup, dir);
  }
  rmSync(workspace, { recursive: true, force: true });
}
process.exit(exitCode);
