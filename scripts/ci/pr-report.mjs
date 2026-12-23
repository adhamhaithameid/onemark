#!/usr/bin/env node
// The PR report step (the sis-backend github-report.php port): aggregates
// build/ci/results into one markdown comment on the pull request. Comments
// dedupe on a marker; on non-PR runs the report prints to stdout instead of
// posting.
//
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY ("owner/repo"), PR_NUMBER (Actions
// provides it on pull_request events) or CHANGE_ID.
import { readFileSync } from 'node:fs';

const out = 'build/ci';
// One list, in aggregate.sh: a second one here missed three gates once.
const aggregate = readFileSync(new URL('./aggregate.sh', import.meta.url), 'utf8');
const gates = (name) => new RegExp(`^${name}="(.*)"$`, 'm').exec(aggregate)[1].split(' ');
const FAILING = gates('failing_gates');
const WARNING = gates('warning_gates');
const MARKER = '<!-- onemark-ci-gates-report -->';

const icon = { pass: '✅', fail: '❌', warn: '⚠️' };
function result(name) {
  try {
    return readFileSync(`${out}/results/${name}`, 'utf8').trim();
  } catch {
    return 'missing';
  }
}

const status = (() => {
  try { return readFileSync(`${out}/status`, 'utf8').trim(); } catch { return 'UNKNOWN'; }
})();

const rows = [];
for (const name of [...FAILING, ...WARNING]) {
  const kind = FAILING.includes(name) ? 'gate' : 'warning';
  const r = result(name);
  const verdict = r === 'missing' ? '⬜ never ran' : (icon[r] ?? r);
  rows.push(`| ${name} (${kind}) | ${verdict} |`);
}

const warnings = (() => {
  try { return readFileSync(`${out}/warnings.txt`, 'utf8').trim(); } catch { return ''; }
})();

const sha = process.env.GITHUB_SHA ?? 'local';
let body = `${MARKER}\n## CI gates — ${status === 'SUCCESS' ? '✅ SUCCESS' : status === 'FAILURE' ? '❌ FAILURE' : status}\n\n`;
body += `Commit ${sha}\n\n| Gate | Result |\n|---|---|\n${rows.join('\n')}\n`;
if (warnings) body += `\n<details><summary>Warnings</summary>\n\n\`\`\`\n${warnings}\n\`\`\`\n</details>\n`;

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const prNumber = process.env.PR_NUMBER ?? process.env.CHANGE_ID ?? '';

async function main() {
  if (!repo || !token || !prNumber) {
    console.log(body);
    console.log('(no repository/token/PR — printed instead of posted)');
    return;
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    'User-Agent': 'onemark-ci-report',
    'Content-Type': 'application/json',
    Accept: 'application/vnd.github+json',
  };
  const api = (path) => `https://api.github.com/repos/${repo}${path}`;
  // A refused request must fail the step. The first three green runs printed
  // "report posted" while GitHub had refused every post: the job held no
  // pull-requests write permission (found 2026-12-18). A report that never
  // reached the PR is not a green pipeline.
  const call = async (path, init = {}) => {
    const response = await fetch(api(path), { ...init, headers });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 400);
      throw new Error(`report not posted: HTTP ${response.status} on ${init.method ?? 'GET'} ${path} — ${detail}`);
    }
    return response.json();
  };
  // Dedupe: find our previous comment and update it in place.
  const list = await call(`/issues/${prNumber}/comments?per_page=100`);
  const existing = Array.isArray(list) ? list.find((c) => c.body?.includes(MARKER)) : undefined;
  const payload = JSON.stringify({ body });
  if (existing) {
    await call(`/issues/comments/${existing.id}`, { method: 'PATCH', body: payload });
    console.log(`report updated on comment ${existing.id}`);
  } else {
    await call(`/issues/${prNumber}/comments`, { method: 'POST', body: payload });
    console.log(`report posted on PR ${prNumber}`);
  }
}

await main();
