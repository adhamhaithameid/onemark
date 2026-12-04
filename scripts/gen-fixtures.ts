/**
 * Fixture generators for the file-manager and hostile-content test suites
 * (onemark-xhu.3, onemark-xhu.6).
 *
 * Nothing here is committed except this script, the tiny hostile-md corpus
 * under test/fixtures/hostile-md/, and the README. Trees are generated on
 * demand into a caller-chosen --out directory, so repos never carry
 * megabytes of fixtures and every consumer can ask for its own scale.
 *
 * Every subcommand is deterministic (fixed-seed PRNG, no clocks in the
 * content) and idempotent (a re-run reproduces the same bytes), which is
 * what lets the smoke test compare two runs byte for byte.
 *
 * Usage: node_modules/.bin/tsx scripts/gen-fixtures.ts <subcommand> [flags]
 * Run with no arguments for the subcommand list.
 */

import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

// --- deterministic PRNG (mulberry32) ---

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rand: () => number, items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;

// --- content templates ---

const TOPICS = ['inbox', 'projects', 'journal', 'reading', 'meetings', 'scratch'] as const;
const SENTENCES = [
  'The parser folds the list markers and keeps the raw source in a parallel buffer.',
  'A virtualised tree only renders the rows inside the viewport, so a ten thousand file vault scrolls like ten.',
  'Atomic writes land through a temp file and a rename, so a crash leaves either the old or the new bytes.',
  'The sanitiser drops every event handler attribute before the HTML reaches the preview pane.',
  'Trash semantics differ per provider: OPFS deletes for good, the folder provider moves to the OS trash.',
  'Search walks the tree with an ignore filter and indexes names first, contents second.',
  'Frontmatter is parsed once at open time and pinned until the next save.',
  'Tab state restores from the session store, including scroll positions and the dirty set.',
] as const;

function noteBody(rand: () => number, title: string): string {
  const parts: string[] = [`# ${title}`, ''];
  parts.push(pick(rand, SENTENCES), pick(rand, SENTENCES), '');
  parts.push('- ' + pick(rand, SENTENCES), '- ' + pick(rand, SENTENCES), '');
  parts.push('```ts', 'export const answer = 42;', '```', '');
  parts.push(`See [the other note](./${pick(rand, TOPICS)}-note-1.md) for context.`, '');
  return parts.join('\n');
}

// --- small filesystem helpers ---

function writeFile(out: string, rel: string, content: string | Uint8Array): void {
  const path = join(out, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

// --- subcommands ---

/** vault-large: 584 dirs, 1000 files, max depth 3, deterministic content. */
function vaultLarge(args: Map<string, string>): number {
  const out = requireOut(args, 'vault-large');
  const rand = prng(0x6d2b79f5);
  const dirs: string[] = [''];

  // Level 1: 24 areas.
  const areas = Array.from({ length: 24 }, (_, i) => `area-${String(i + 1).padStart(2, '0')}`);
  for (const area of areas) dirs.push(area);

  // Level 2: 13 subfolders per area (312).
  const subs: string[] = [];
  for (const area of areas) {
    for (let s = 1; s <= 13; s++) {
      const sub = `${area}/topic-${String(s).padStart(2, '0')}`;
      subs.push(sub);
      dirs.push(sub);
    }
  }

  // Level 3: 248 leaf folders, one under each of the first 248 subfolders in
  // a deterministic rotation, so the tree stays balanced without a clock.
  for (let k = 0; k < 248; k++) {
    const parent = subs[k % subs.length] as string;
    const leaf = `${parent}/deep-${String(k).padStart(3, '0')}`;
    dirs.push(leaf);
  }
  // dirs.length === 584 (1 root excluded + 24 + 312 + 248) — see README.

  // Files: exactly 1000, distributed 1..3 per folder by a fixed stride,
  // nudged round-robin (never below 1) to land on the exact count.
  const counts = dirs.map((_, i) => 1 + ((i * 7) % 3));
  let delta = 1000 - counts.reduce((a, b) => a + b, 0);
  const step = delta > 0 ? 1 : -1;
  for (let i = 0; delta !== 0; i++) {
    const idx = i % counts.length;
    const next = (counts[idx] as number) + step;
    if (next >= 1) {
      counts[idx] = next;
      delta -= step;
    }
  }

  let fileNo = 0;
  dirs.forEach((dir, i) => {
    const n = counts[i] as number;
    for (let k = 0; k < n; k++) {
      fileNo++;
      const topic = pick(rand, TOPICS);
      const title = `${cap(topic)} note ${fileNo}`;
      writeFile(out, join(dir, `${topic}-note-${String(fileNo).padStart(4, '0')}.md`), noteBody(rand, title));
    }
  });

  console.log(`vault-large: files=${fileNo} dirs=${dirs.length - 1} out=${out}`);
  return 0;
}

const cap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

/** vault-huge: one markdown file of a requested size (default 5 MiB). */
function vaultHuge(args: Map<string, string>): number {
  const out = requireOut(args, 'vault-huge');
  const mb = Number(args.get('mb') ?? 5);
  if (!Number.isFinite(mb) || mb <= 0) {
    console.error('vault-huge: --mb must be a positive number');
    return 2;
  }
  const target = Math.round(mb * 1024 * 1024);
  const head = '# Huge note\n\n';
  const block = 'A repeated paragraph block for size.\nThe second line adds bulk.\n\n';
  // All content is ASCII, so string length equals byte length.
  let body = head;
  let size = head.length;
  while (size + block.length <= target - 1024) {
    body += block;
    size += block.length;
  }
  // One filler line lands the file on the exact requested byte count.
  const pad = target - size;
  if (pad > 0) body += `Filler ${'x'.repeat(pad - 8)}\n`;
  const final = Buffer.from(body, 'utf8');
  if (final.includes(0)) {
    console.error('vault-huge: internal error, NUL byte in output');
    return 1;
  }
  writeFile(out, join('vault-huge', 'huge-note.md'), final);
  console.log(`vault-huge: bytes=${final.length} target=${target} out=${out}`);
  return 0;
}

/** folder-deep: a chain of nested folders, each with a note. */
function folderDeep(args: Map<string, string>): number {
  const out = requireOut(args, 'folder-deep');
  const depth = Number(args.get('depth') ?? 200);
  if (!Number.isInteger(depth) || depth < 1 || depth > 512) {
    console.error('folder-deep: --depth must be an integer in [1, 512]');
    return 2;
  }
  // The outer folder counts as depth level 1: it carries a note plus the
  // chain deep-001…deep-(depth-1); the innermost level carries only its note.
  let rel = 'folder-deep';
  writeFile(out, join(rel, 'note.md'), '# Deep note 0\n\nThe outermost level.\n');
  for (let i = 1; i < depth; i++) {
    rel = join(rel, `deep-${String(i).padStart(3, '0')}`);
    writeFile(out, join(rel, 'note.md'), `# Deep note ${i}\n\nDepth ${i} of ${depth}.\n`);
  }
  console.log(`folder-deep: depth=${depth} out=${out}`);
  return 0;
}

/** folder-symlink-loop: a two-link symlink cycle plus one real file. */
function folderSymlinkLoop(args: Map<string, string>): number {
  const out = requireOut(args, 'folder-symlink-loop');
  const base = join(out, 'folder-symlink-loop');
  mkdirSync(base, { recursive: true });
  symlinkSync('b', join(base, 'a'));
  symlinkSync('a', join(base, 'b'));
  writeFileSync(join(base, 'keeper.md'), '# Keeper\n\nA real file beside the loop.\n');
  console.log(`folder-symlink-loop: links=2 out=${base}`);
  return 0;
}

/** binary-named-md: a .md name over PNG-magic binary content. */
function binaryNamedMd(args: Map<string, string>): number {
  const out = requireOut(args, 'binary-named-md');
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const filler = Buffer.alloc(2048, 0xa5);
  const buf = Buffer.concat([pngMagic, filler]);
  writeFile(out, join('binary-named-md', 'notes.md'), buf);
  console.log(`binary-named-md: bytes=${buf.length} out=${out}`);
  return 0;
}

/** folder-100k: 100k tiny files — opt-in through --scale, refused otherwise. */
function folder100k(args: Map<string, string>): number {
  const out = requireOut(args, 'folder-100k');
  if (!args.has('scale')) {
    console.error('folder-100k: materialising 100,000 files needs an explicit --scale flag');
    console.error('  run: gen-fixtures.ts folder-100k --scale=1 --out=<dir>');
    return 2;
  }
  const fans = 100; // folders
  const perFan = 1000; // files per folder
  const line = 'tiny\n';
  for (let f = 0; f < fans; f++) {
    const dir = join('folder-100k', `fan-${String(f).padStart(3, '0')}`);
    for (let k = 0; k < perFan; k++) {
      writeFile(out, join(dir, `f-${String(k).padStart(4, '0')}.md`), line);
    }
  }
  console.log(`folder-100k: files=${fans * perFan} dirs=${fans} out=${out}`);
  return 0;
}

/** table-huge: one enormous markdown table (default 100k rows). */
function tableHuge(args: Map<string, string>): number {
  const out = requireOut(args, 'table-huge');
  const rows = Number(args.get('rows') ?? 100_000);
  if (!Number.isInteger(rows) || rows < 1) {
    console.error('table-huge: --rows must be a positive integer');
    return 2;
  }
  const lines: string[] = ['# Enormous table', '', '| col-a | col-b | col-c |', '| --- | --- | --- |'];
  for (let i = 0; i < rows; i++) {
    // col-c cycles on a fixed modulus so any row index is reconstructible.
    lines.push(`| row-${i} | ${i * 2} | alpha-${i % 7} |`);
  }
  writeFile(out, join('hostile-md', 'enormous-table.md'), lines.join('\n') + '\n');
  console.log(`table-huge: rows=${rows} out=${out}`);
  return 0;
}

/** million-links: one document with a huge number of relative links. */
function millionLinks(args: Map<string, string>): number {
  const out = requireOut(args, 'million-links');
  const links = Number(args.get('links') ?? 1_000_000);
  if (!Number.isInteger(links) || links < 1) {
    console.error('million-links: --links must be a positive integer');
    return 2;
  }
  const lines: string[] = ['# Million links', '', 'A hostile document: one link per line, all relative.', ''];
  for (let i = 0; i < links; i++) {
    lines.push(`[link ${i}](./target-${i}.md)`);
    writeFile(out, join('million-links-targets', `target-${i}.md`), `# Target ${i}\n`);
  }
  writeFile(out, join('hostile-md', 'million-links.md'), lines.join('\n') + '\n');
  console.log(`million-links: links=${links} out=${out}`);
  return 0;
}

// --- CLI plumbing ---

function requireOut(args: Map<string, string>, sub: string): string {
  const out = args.get('out');
  if (!out) {
    console.error(`${sub}: --out=<dir> is required`);
    process.exit(2);
  }
  return out;
}

function parseArgs(argv: string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (const arg of argv) {
    const match = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/i.exec(arg);
    if (!match) {
      console.error(`bad argument: ${arg} (expected --flag or --flag=value)`);
      process.exit(2);
    }
    args.set(match[1] as string, match[2] ?? '');
  }
  return args;
}

const SUBCOMMANDS: ReadonlyMap<string, (args: Map<string, string>) => number> = new Map([
  ['vault-large', vaultLarge],
  ['vault-huge', vaultHuge],
  ['folder-deep', folderDeep],
  ['folder-symlink-loop', folderSymlinkLoop],
  ['binary-named-md', binaryNamedMd],
  ['folder-100k', folder100k],
  ['table-huge', tableHuge],
  ['million-links', millionLinks],
]);

function main(): number {
  const [sub, ...rest] = process.argv.slice(2);
  if (!sub || sub === '--help' || sub === '-h') {
    console.log('usage: tsx scripts/gen-fixtures.ts <subcommand> [flags]');
    console.log('subcommands:');
    for (const name of SUBCOMMANDS.keys()) console.log(`  ${name}`);
    return sub ? 0 : 2;
  }
  const run = SUBCOMMANDS.get(sub);
  if (!run) {
    console.error(`unknown subcommand: ${sub}`);
    return 2;
  }
  try {
    return run(parseArgs(rest));
  } catch (e) {
    console.error(`${sub} failed:`, e instanceof Error ? e.message : e);
    return 1;
  }
}

process.exit(main());
