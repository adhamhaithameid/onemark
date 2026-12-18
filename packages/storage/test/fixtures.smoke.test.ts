/**
 * Smoke test for the fixture generators (scripts/gen-fixtures.ts).
 *
 * Contract under test: each subcommand is deterministic, idempotent, and
 * writes its tree under the `--out` root. The smoke run uses small scales
 * into a temp dir; it never materialises the opt-in 100k-folder fixture.
 *
 * Consumers of the generated fixtures: folder-tree virtualisation tests
 * (onemark-4mr.2), StorageProvider v2 tree ops (onemark-g61.1), hostile
 * content rendering tests.
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const GEN_SCRIPT = join(REPO_ROOT, 'scripts', 'gen-fixtures.ts');
const TSX_BIN = join(REPO_ROOT, 'node_modules', '.bin', 'tsx');

interface GenResult {
  status: number;
  stdout: string;
  stderr: string;
}

function runGen(args: string[]): GenResult {
  const res = spawnSync(TSX_BIN, [GEN_SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 120_000,
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

interface WalkEntry {
  rel: string;
  isDir: boolean;
}

function walk(root: string): WalkEntry[] {
  const out: WalkEntry[] = [];
  const stack: string[] = [''];
  for (;;) {
    const rel = stack.pop();
    if (rel === undefined) break;
    const abs = rel === '' ? root : join(root, rel);
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const isDir = entry.isDirectory();
      out.push({ rel: childRel, isDir });
      if (isDir) stack.push(childRel);
    }
  }
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

describe('fixture generators', () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'onemark-fixtures-smoke-'));

  afterAll(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it(
    'vault-large: deterministic branching tree, exact file count',
    { timeout: 30_000 },
    () => {
      const out = join(tmpRoot, 'vault-large');
      const first = runGen(['vault-large', `--out=${out}`]);
      expect(first.status).toBe(0);
      expect(first.stdout).toContain('files=1000');
      expect(first.stdout).toContain('dirs=584');

      const entries = walk(out);
      const dirs = entries.filter((e) => e.isDir);
      const notes = entries.filter((e) => !e.isDir && e.rel.endsWith('.md'));
      expect(dirs.length).toBe(584);
      expect(notes.length).toBe(1000);

      const maxDepth = Math.max(...notes.map((e) => e.rel.split('/').length - 1));
      expect(maxDepth).toBe(3);

      const untitled = notes.filter(
        (e) => !readFileSync(join(out, e.rel), 'utf8').startsWith('# '),
      );
      expect(untitled).toEqual([]);

      // Idempotent re-run: same tree, same bytes.
      const samplePath = join(out, notes[0]?.rel ?? '');
      const sampleBefore = readFileSync(samplePath);
      const second = runGen(['vault-large', `--out=${out}`]);
      expect(second.status).toBe(0);
      expect(walk(out)).toEqual(entries);
      expect(readFileSync(samplePath)).toEqual(sampleBefore);
    },
  );

  it('vault-huge: file size lands on the requested MB', () => {
    const out = join(tmpRoot, 'vault-huge');
    const res = runGen(['vault-huge', '--mb=2', `--out=${out}`]);
    expect(res.status).toBe(0);
    const path = join(out, 'vault-huge', 'huge-note.md');
    const target = 2 * 1024 * 1024;
    expect(Math.abs(statSync(path).size - target)).toBeLessThanOrEqual(2048);
    const buf = readFileSync(path);
    expect(buf.subarray(0, 2).toString('utf8')).toBe('# ');
    expect(buf.includes(0)).toBe(false);
  });

  it('folder-deep: chain reaches the requested depth', () => {
    const depth = 24;
    const out = join(tmpRoot, 'folder-deep');
    const res = runGen(['folder-deep', `--depth=${depth}`, `--out=${out}`]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain(`depth=${depth}`);
    let dir = join(out, 'folder-deep');
    for (let i = 0; i < depth; i++) {
      const entries = readdirSync(dir).sort();
      if (i < depth - 1) {
        expect(entries).toEqual([`deep-${pad(i + 1, 3)}`, 'note.md']);
        dir = join(dir, `deep-${pad(i + 1, 3)}`);
      } else {
        expect(entries).toEqual(['note.md']);
      }
    }
  });

  it('folder-symlink-loop: two-link cycle exists', () => {
    const out = join(tmpRoot, 'folder-symlink-loop');
    const res = runGen(['folder-symlink-loop', `--out=${out}`]);
    expect(res.status).toBe(0);
    const base = join(out, 'folder-symlink-loop');
    expect(res.stdout).toContain('links=2');
    expect(lstatSync(join(base, 'a')).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(base, 'b')).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(base, 'a'))).toBe('b');
    expect(readlinkSync(join(base, 'b'))).toBe('a');
    expect(existsSync(join(base, 'keeper.md'))).toBe(true);
  });

  it('binary-named-md: notes.md holds PNG binary content', () => {
    const out = join(tmpRoot, 'binary-named-md');
    const res = runGen(['binary-named-md', `--out=${out}`]);
    expect(res.status).toBe(0);
    const buf = readFileSync(join(out, 'binary-named-md', 'notes.md'));
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    expect(buf.length).toBeGreaterThan(1024);
    expect(buf.subarray(0, 4).equals(pngMagic)).toBe(true);
  });

  it('folder-100k: refuses to materialise without explicit --scale', () => {
    const out = join(tmpRoot, 'folder-100k');
    const res = runGen(['folder-100k', `--out=${out}`]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('--scale');
    expect(existsSync(join(out, 'folder-100k'))).toBe(false);
  });

  it('table-huge: small row count produces the documented shape', () => {
    const out = join(tmpRoot, 'table-huge');
    const res = runGen(['table-huge', '--rows=50', `--out=${out}`]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('rows=50');
    const text = readFileSync(join(out, 'hostile-md', 'enormous-table.md'), 'utf8');
    expect(text).toContain('| col-a | col-b | col-c |');
    expect(text).toContain('| row-49 | 98 | alpha-0 |');
  });

  it('million-links: small link count produces the documented shape', () => {
    const out = join(tmpRoot, 'million-links');
    const res = runGen(['million-links', '--links=20', `--out=${out}`]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('links=20');
    const text = readFileSync(join(out, 'hostile-md', 'million-links.md'), 'utf8');
    expect(text).toContain('[link 19](./target-19.md)');
  });

  it('hostile-md corpus: committed, tiny, marker-complete', () => {
    const corpus = join(REPO_ROOT, 'test', 'fixtures', 'hostile-md');
    const expected: Record<string, (text: string) => boolean> = {
      'xss-vectors.md': (t) => t.includes('<script') && t.includes('onerror=') && t.includes('javascript:'),
      'idn-homoglyph.md': (t) => /\p{Script=Cyrillic}/u.test(t) && t.includes('https://'),
      'unclosed-tags.md': (t) => t.includes('<b>') && t.includes('```ts'),
      'rtl-bidi.md': (t) => t.includes('\u202E'),
      'frontmatter-abuse.md': (t) => t.startsWith('---'),
      'html-comment-nesting.md': (t) => t.includes('<!--'),
    };
    let total = 0;
    for (const [name, marker] of Object.entries(expected)) {
      const path = join(corpus, name);
      expect(existsSync(path), name).toBe(true);
      const buf = readFileSync(path);
      expect(buf.length, `${name} must stay under 8 KiB`).toBeLessThan(8192);
      total += buf.length;
      expect(marker(buf.toString('utf8')), `${name} marker`).toBe(true);
    }
    expect(total, 'whole corpus must stay under 64 KiB').toBeLessThan(65_536);
  });
});
