/**
 * Security pins for the Tauri shell (onemark-5bw.2; threat model TM-001,
 * TM-002, TM-006, TM-010).
 *
 * These are recorded checks, not unit tests of behaviour: each one reads a
 * source file and fails when a hardening property regresses. The shell's
 * runtime scope behaviour cannot run headlessly in vitest, so the pins hold
 * the *inputs* that decide it — the capability JSON, the CSP, the shell's
 * command list, and the options the app passes to the folder picker.
 *
 * Evidence for the scope semantics pinned here (read from the vendored plugin
 * sources, 2026-11-19):
 * - `tauri-plugin-fs` `allow-*` permissions carry **no pre-configured scope**
 *   ("Enables the read_dir command without any pre-configured scope"); every
 *   path must be allowed by the runtime scope.
 * - `tauri-plugin-dialog` `open` adds the picked path with
 *   `fs_scope.allow_directory(path, options.recursive)`.
 * - Tauri core `Scope::allow_directory(path, false)` pushes patterns
 *   `<path>` + `<path>/*` (direct entries only); `true` pushes `<path>/**`
 *   (the whole tree).
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { FOLDER_OPEN_OPTIONS } from '../src/folder-open-options.js';
import { CSP_META } from '../src/csp.js';

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'); // apps/web
const REPO_ROOT = resolve(WEB_ROOT, '..', '..'); // worktree root
const shellPath = (parts: string): string =>
  readFileSync(resolve(REPO_ROOT, 'src-tauri', parts), 'utf8');

describe('folder picker scope (TM-006)', () => {
  it('picks one folder without recursion, so the runtime scope covers direct entries only', () => {
    expect(FOLDER_OPEN_OPTIONS.directory).toBe(true);
    expect(FOLDER_OPEN_OPTIONS.multiple).toBe(false);
    // A `recursive: true` here widens the fs runtime scope from `<picked>/*`
    // (direct entries) to `<picked>/**` (every descendant). Notes-mode tree
    // browsing will need that widening — it must be a deliberate change that
    // updates this pin and the threat model, not an option drift.
    expect((FOLDER_OPEN_OPTIONS as Record<string, unknown>).recursive).not.toBe(true);
  });
});

describe('Tauri capability set (TM-001, TM-010)', () => {
  const capability = JSON.parse(shellPath('capabilities/default.json')) as {
    permissions: Array<string | { identifier: string; allow?: unknown[] }>;
  };
  const identifiers = capability.permissions.map((p) =>
    typeof p === 'string' ? p : p.identifier,
  );

  it('grants no shell execution', () => {
    const shell = identifiers.filter((id) => id.includes('shell'));
    expect(shell).toEqual([]);
  });

  it('grants no remove: deletion arrives with Notes mode and its own decision (TM-001)', () => {
    // No UI path calls storage.remove today; the grant was speculative surface.
    expect(identifiers).not.toContain('fs:allow-remove');
  });

  it('keeps the fs command set minimal', () => {
    // The tree-operation grants (mkdir/rename/copy-file/watch) joined with
    // the storage-v2 integration (onemark-g61.9); exists joined when the
    // atomic write path needed it (onemark-76u.5.3); remove stays out.
    const fs = identifiers.filter((id) => id.startsWith('fs:')).sort();
    expect(fs).toEqual([
      'fs:allow-copy-file',
      'fs:allow-exists',
      'fs:allow-mkdir',
      'fs:allow-read-dir',
      'fs:allow-read-text-file',
      'fs:allow-rename',
      'fs:allow-stat',
      'fs:allow-watch',
      'fs:allow-write-text-file',
    ]);
  });

  it('restricts the opener to web and mail schemes', () => {
    const opener = capability.permissions.find(
      (p) => typeof p === 'object' && p.identifier === 'opener:allow-open-url',
    ) as { allow: Array<{ url: string }> } | undefined;
    expect(opener).toBeDefined();
    expect(opener?.allow.map((a) => a.url)).toEqual(['http://*', 'https://*', 'mailto:*']);
  });
});

describe('desktop CSP (TM-001)', () => {
  const conf = JSON.parse(shellPath('tauri.conf.json')) as {
    app: { security: { csp: string } };
  };
  const csp = conf.app.security.csp;

  it('keeps script execution locked to the bundle and WASM', () => {
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).not.toContain("'unsafe-eval'"); // full eval stays closed
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'"); // sync-style fetches cannot leave
  });

  it('matches the web meta policy directive for directive (onemark-5bw.8)', () => {
    const directives = (s: string) => s.split(';').map((d) => d.trim()).filter(Boolean).sort();
    expect(directives(csp)).toEqual(directives(CSP_META));
  });
});

describe('shell command surface (TM-010)', () => {
  const lib = shellPath('src/lib.rs');

  it('registers no greet command', () => {
    expect(lib).not.toContain('fn greet');
    expect(lib).not.toContain('greet,');
  });

  it('registers no shell plugin', () => {
    expect(lib).not.toContain('tauri_plugin_shell');
  });
});
