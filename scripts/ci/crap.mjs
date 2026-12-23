#!/usr/bin/env node
/**
 * The CRAP gate: complexity² × (1 − coverage)³ + complexity, per function.
 * It is high for code that is hard to follow and not tested. Fails above the
 * limit (30, the value of the metric's authors).
 *
 *   node scripts/ci/crap.mjs [--max 30] <package dir> …
 *
 * Reads `coverage/coverage-final.json` of each package (vitest --coverage).
 */
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';

const args = process.argv.slice(2);
const at = args.indexOf('--max');
const max = at < 0 ? 30 : Number(args.splice(at, 2)[1]);

const BRANCHES = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  // Modified complexity: a switch counts once. A flat table of 60 node types is
  // long, not hard.
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.CatchClause,
]);
const LOGIC = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

/** Every function of a file with its own complexity; inner functions count for themselves. */
function functionsOf(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node, owner) => {
    let current = owner;
    if (ts.isFunctionLike(node) && node.body) {
      const line = (position) => source.getLineAndCharacterOfPosition(position).line + 1;
      const name = node.name?.getText(source) ?? node.parent?.name?.getText?.(source) ?? '(anonymous)';
      current = { name, start: line(node.getStart(source)), end: line(node.end), complexity: 1 };
      found.push(current);
    } else if (current && (BRANCHES.has(node.kind) || (ts.isBinaryExpression(node) && LOGIC.has(node.operatorToken.kind)))) {
      current.complexity += 1;
    }
    ts.forEachChild(node, (child) => visit(child, current));
  };
  visit(source, undefined);
  return found;
}

const rows = [];
for (const dir of args) {
  const coverage = JSON.parse(readFileSync(join(dir, 'coverage/coverage-final.json'), 'utf8'));
  for (const [file, data] of Object.entries(coverage)) {
    const statements = Object.entries(data.statementMap).map(([id, { start }]) => ({ line: start.line, hit: data.s[id] > 0 }));
    const functions = functionsOf(file);
    for (const fn of functions) {
      const inner = functions.filter((other) => other !== fn && other.start >= fn.start && other.end <= fn.end);
      const own = statements.filter(
        ({ line }) => line >= fn.start && line <= fn.end && !inner.some((other) => line > other.start && line < other.end),
      );
      const covered = own.length === 0 ? 1 : own.filter((s) => s.hit).length / own.length;
      const crap = fn.complexity ** 2 * (1 - covered) ** 3 + fn.complexity;
      rows.push({ crap, covered, ...fn, file: relative(process.cwd(), file) });
    }
  }
}
rows.sort((a, b) => b.crap - a.crap);
const bad = rows.filter((row) => row.crap > max);
console.log(`CRAP: ${rows.length} functions, ${bad.length} above ${max}, highest ${rows[0]?.crap.toFixed(1) ?? 0}`);
for (const row of (bad.length > 0 ? bad : rows.slice(0, 5))) {
  console.log(`  ${row.crap.toFixed(1).padStart(6)}  ${row.file}:${row.start} ${row.name} (complexity ${row.complexity}, coverage ${Math.round(row.covered * 100)}%)`);
}
process.exit(bad.length > 0 ? 1 : 0);
