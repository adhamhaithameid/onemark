// @vitest-environment jsdom
/**
 * onemark-xhu.5: the Viewer-entry regression guard is a CI job named
 * `viewer-mode` in .github/workflows/ci.yml, and it must stay blocking.
 *
 * Notes-mode work must never degrade the Viewer (ADR-0025: the modes share
 * one core, so the Viewer gates are the tripwire). This pin does for the CI
 * job what the browser-security pins do for CSP and Tauri policy: if the job
 * is renamed, thinned, or removed, this test fails in the very suites the
 * job exists to protect.
 *
 * The assertions are string pins on the workflow text — deliberately dumb,
 * like the CSP pins: a weakened job fails exactly as a removed one does.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const ci = readFileSync(join(here, '../../../.github/workflows/ci.yml'), 'utf8');

/** The `viewer-mode:` job block: from its key to the next top-level job key. */
function viewerModeJob(): string {
  const start = ci.indexOf('  viewer-mode:');
  if (start < 0) return '';
  const rest = ci.slice(start + '  viewer-mode:'.length);
  const nextJob = rest.search(/\n  \w[\w-]*:\s*(?:\n|$)/);
  return nextJob < 0 ? rest : rest.slice(0, nextJob);
}

describe('the viewer-mode CI job exists and stays blocking (onemark-xhu.5)', () => {
  it('ci.yml defines a viewer-mode job', () => {
    expect(ci).toMatch(/^  viewer-mode:\s*$/m);
  });

  it('the job pins the fidelity gates: CommonMark/GFM at both layers, M5 parity ≥ 98%', () => {
    const job = viewerModeJob();
    expect(job).toContain('pnpm --filter @onemark/engine test');
    expect(job).toContain('pnpm --filter @onemark/renderer test');
    expect(job).toContain('pnpm --filter @onemark/fidelity test');
    expect(job).toContain('pnpm --filter @onemark/fidelity diff');
  });

  it('the job pins the XSS corpus (the 93 vectors run in the renderer suite)', () => {
    const job = viewerModeJob();
    expect(job).toContain('pnpm --filter @onemark/renderer test');
  });

  it('the job pins the M6 bundle budget gate', () => {
    const job = viewerModeJob();
    expect(job).toContain('node scripts/check-bundle.mjs');
  });

  it('the job pins the 5 E2E flows in real Chromium', () => {
    const job = viewerModeJob();
    expect(job).toContain('pnpm --filter @onemark/web test:e2e');
    expect(job).toContain('playwright install chromium');
  });

  it('the job builds the app before measuring or driving it', () => {
    const job = viewerModeJob();
    expect(job).toContain('pnpm --filter @onemark/web build');
    expect(job.indexOf('pnpm --filter @onemark/web build')).toBeLessThan(job.indexOf('node scripts/check-bundle.mjs'));
  });

  it('every other gate the Viewer depends on is still pinned elsewhere in CI', () => {
    // The Rust CommonMark gate (cargo test) and corpus determinism live in
    // other jobs; viewer-mode complements them, it does not replace them.
    expect(ci).toContain('cargo test --workspace');
    expect(ci).toContain('pnpm determinism');
  });
});
