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

import { CSP_META } from '../src/csp.js';

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'); // apps/web
const REPO_ROOT = resolve(WEB_ROOT, '..', '..'); // worktree root
const shellPath = (parts: string): string =>
  readFileSync(resolve(REPO_ROOT, 'src-tauri', parts), 'utf8');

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

  it('gives the webview no file access: the fs plugin only watches', () => {
    // Reads and writes go through src-tauri/src/library.rs, which knows the
    // folders that the user opened. A plugin grant would go around it.
    expect(identifiers.filter((id) => id.startsWith('fs:'))).toEqual(['fs:allow-watch']);
    expect(identifiers.filter((id) => id.startsWith('dialog:'))).toEqual([]);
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
    app: { security: { csp: string; dangerousDisableAssetCspModification?: unknown } };
  };

  it('reaches the app as it is written, for styles only', () => {
    // Tauri adds a nonce, and with a nonce the web view ignores 'unsafe-inline'.
    // Then the editor has no styles, and the text falls below its line numbers.
    expect(conf.app.security.dangerousDisableAssetCspModification).toEqual(['style-src']);
  });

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

  it('registers file commands only from the guarded module', () => {
    const handler = lib.slice(lib.indexOf('generate_handler!['), lib.indexOf('])', lib.indexOf('generate_handler![')));
    const commands = [...handler.matchAll(/([a-z_]+)::([a-z0-9_]+)/g)].map((m) => `${m[1]}::${m[2]}`);
    expect(commands.length).toBeGreaterThan(10);
    const free = commands.filter((name) => !name.startsWith('library::'));
    expect(free).toEqual(['appdata::appdata_read', 'appdata::appdata_write', 'folder_tree::e2e_harness_config', 'links::library_take_links']);
  });

  it('gives links of our own scheme to the page, and takes nothing from it (TM-017)', () => {
    const links = shellPath('src/links.rs');
    expect(links).toContain('eq_ignore_ascii_case("onemark:")');
    expect(links).toContain('pub fn library_take_links(window: WebviewWindow, links: State<\'_, Links>) -> Vec<String>');
    expect(links).not.toMatch(/std::(?:fs|process|net)/);
  });

  it('builds the watcher that the capability allows', () => {
    // Without the feature the command is missing, and only a real build shows it.
    expect(shellPath('Cargo.toml')).toMatch(/tauri-plugin-fs = .*features = \["watch"\]/);
  });

  it('keeps the library file private to Rust', () => {
    expect(shellPath('src/appdata.rs')).toContain('eq_ignore_ascii_case(crate::library::STATE_FILE)');
  });

  it('registers no greet command', () => {
    expect(lib).not.toContain('fn greet');
    expect(lib).not.toContain('greet,');
  });

  it('registers no shell plugin', () => {
    expect(lib).not.toContain('tauri_plugin_shell');
  });
});
