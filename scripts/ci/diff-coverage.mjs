#!/usr/bin/env node
// Diff coverage (the sis-backend gate): line coverage on the lines this
// change adds or modifies, against the merge base with the target branch.
//
// Usage:
//   node scripts/ci/diff-coverage.mjs --base origin/master \
//     --min 70 --coverage packages/engine/coverage/coverage-final.json ...
//
// Inputs are vitest v8 `coverage-final.json` files (istanbul-shaped:
// statementMap + s maps, absolute file paths as keys). Only added/modified
// lines of source files under packages/ or apps/ count; test files, .d.ts
// and dist output never do. Fewer than 20 executable changed lines emits a
// ::warning:: and passes (the sis-backend convention: too small to judge).
// Exit 0 pass/warn, 1 below threshold.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] !== undefined) return process.argv[i + 1];
  return fallback;
}

const base = arg('base', 'origin/master');
const min = Number(arg('min', '70'));
const coverageArgs = [];
for (let i = 0; i < process.argv.length; i++) {
  if (process.argv[i] === '--coverage') coverageArgs.push(process.argv[i + 1]);
}
if (coverageArgs.length === 0) {
  console.error('diff-coverage: no --coverage files given');
  process.exit(2);
}

const repo = resolve('.');
const mergeBase = execFileSync('git', ['merge-base', base, 'HEAD'], { encoding: 'utf8' }).trim();
const diff = execFileSync(
  'git',
  ['diff', '--unified=0', '--no-color', `${mergeBase}..HEAD`],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
);

// Collect added line numbers per changed source file.
const added = new Map(); // repo-relative path -> Set<line>
let currentFile = null;
for (const line of diff.split('\n')) {
  const fileMatch = line.startsWith('+++ b/');
  if (fileMatch) {
    currentFile = line.slice(6);
    continue;
  }
  if (!line.startsWith('@@') || currentFile === null) continue;
  const hunk = /@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
  if (!hunk) continue;
  const start = Number(hunk[1]);
  const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
  if (!added.has(currentFile)) added.set(currentFile, new Set());
  const set = added.get(currentFile);
  for (let n = start; n < start + count; n++) set.add(n);
}

// Only source files count as executable change surface: the packages and
// apps that carry a coverage report. CI scripts, the fidelity harness and
// the benchmarks run under their own gates, never under vitest coverage, so
// counting them reports 0% for lines that no report can see. The predicate
// was wider than this contract until 2026-12-18: the gate stayed green only
// while fewer than 20 such lines changed.
const isSource = (path) =>
  /^(packages|apps)\//.test(path) &&
  /\.(ts|tsx|mjs)$/.test(path) &&
  !/\.d\.ts$/.test(path) &&
  !/(^|\/)(test|tests|e2e|dist|coverage)\//.test(path) &&
  !/\.test\.|\.spec\./.test(path);

// Load coverage and index statement line ranges per file.
const coveredLines = new Map(); // abs path -> Set<covered lines>
const executableLines = new Map(); // abs path -> Set<all statement lines>
for (const rel of coverageArgs) {
  const file = resolve(repo, rel);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  for (const [absPath, entry] of Object.entries(data)) {
    const covered = coveredLines.get(absPath) ?? new Set();
    const executable = executableLines.get(absPath) ?? new Set();
    for (const [id, loc] of Object.entries(entry.statementMap ?? {})) {
      for (let n = loc.start.line; n <= loc.end.line; n++) executable.add(n);
      if ((entry.s?.[id] ?? 0) > 0) {
        for (let n = loc.start.line; n <= loc.end.line; n++) covered.add(n);
      }
    }
    coveredLines.set(absPath, covered);
    executableLines.set(absPath, executable);
  }
}

let executable = 0;
let hit = 0;
const misses = [];
for (const [file, lines] of added) {
  if (!isSource(file)) continue;
  const abs = isAbsolute(file) ? file : join(repo, file);
  const exec = executableLines.get(abs);
  const cov = coveredLines.get(abs);
  if (!exec) {
    // No coverage data for this file at all: every added line is executable
    // and uncovered (a new file the suites never import).
    for (const n of lines) {
      executable++;
      misses.push(`${file}:${n}`);
    }
    continue;
  }
  for (const n of lines) {
    if (!exec.has(n)) continue; // comments, blanks, braces — not executable
    executable++;
    if (cov.has(n)) hit++;
    else misses.push(`${file}:${n}`);
  }
}

if (executable === 0) {
  console.log('diff-coverage: no executable changed lines');
  process.exit(0);
}

const pct = (hit / executable) * 100;
console.log(`diff-coverage: ${hit}/${executable} changed lines covered = ${pct.toFixed(2)}% (min ${min}%)`);
if (executable < 20) {
  console.log('::warning::diff-coverage surface below 20 executable lines — informational only');
  process.exit(0);
}
if (pct < min) {
  console.log(`::warning::diff-coverage below ${min}% — uncovered lines:`);
  for (const m of misses.slice(0, 20)) console.log(`  ${m}`);
  process.exit(1);
}
process.exit(0);
