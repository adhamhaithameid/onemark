// @vitest-environment jsdom
/**
 * Perf floor for the Notes-mode surfaces (onemark-7et.4, ADR-0030).
 *
 * The same discipline as bench/test/perf-floor.test.ts and ADR-0016: Node/jsdom
 * cannot *arbitrate* a render budget (no real layout, no real paint), so the
 * gate here is structural — a 10,000-entry tree must mount completely, with
 * every row present and the expected shape — while the measured median is
 * recorded as a floor for the browser-arbitrated budgets in ADR-0030.
 *
 * Gated: completion and structural correctness (deterministic, zero timing
 * assertions, therefore zero flake). Not gated: the wall-clock number — that
 * arbitrates in a browser, on a quiet machine, per ADR-0016.
 *
 * The mount mirrors the planned Notes sidebar: one flat container of row
 * elements (folders first, then files), each row a clickable div with a
 * name span and a kind marker. No Notes component exists yet
 * (onemark-g61 lands the library); this pins the DOM-scale feasibility the
 * component must meet.
 */

import { describe, expect, it } from 'vitest';

const FILE_COUNT = 10_000;
const FOLDER_EVERY = 20; // ~500 folders among the files

interface Entry {
  name: string;
  kind: 'folder' | 'file';
  depth: number;
}

function syntheticEntries(): Entry[] {
  const entries: Entry[] = [];
  for (let i = 0; i < FILE_COUNT; i++) {
    if (i % FOLDER_EVERY === 0) {
      entries.push({ name: `folder-${String(i / FOLDER_EVERY).padStart(4, '0')}`, kind: 'folder', depth: 0 });
    }
    entries.push({ name: `note-${String(i).padStart(5, '0')}.md`, kind: 'file', depth: 1 });
  }
  return entries;
}

/** Mounts the tree the way the Notes sidebar will: rows into one container. */
function mountTree(entries: Entry[]): HTMLElement {
  const tree = document.createElement('div');
  tree.className = 'onemark-tree';
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = `onemark-tree-row onemark-tree-${entry.kind}`;
    row.dataset['kind'] = entry.kind;
    row.dataset['depth'] = String(entry.depth);
    const label = document.createElement('span');
    label.className = 'onemark-tree-name';
    label.textContent = entry.name;
    row.append(label);
    tree.append(row);
  }
  document.body.append(tree);
  return tree;
}

describe('Notes perf floor — 10,000-entry tree (onemark-7et.4, ADR-0030)', () => {
  it('mounts a 10k-entry tree completely; median recorded for browser arbitration', () => {
    const entries = syntheticEntries();
    const samples: number[] = [];
    let tree: HTMLElement | undefined;
    // Warm-up pass, then two measured passes; median of 3. Each pass replaces
    // the tree (no accumulation), and the last pass stays mounted for the
    // structural assertions below.
    for (let run = 0; run < 3; run++) {
      tree?.remove();
      const t0 = performance.now();
      tree = mountTree(entries);
      samples.push(performance.now() - t0);
    }
    const median = samples.sort((a, b) => a - b)[1]!;

    // The gate: structural completeness, not the clock.
    const rows = document.querySelectorAll('.onemark-tree-row');
    expect(rows.length).toBe(FILE_COUNT + Math.ceil(FILE_COUNT / FOLDER_EVERY));
    const first = document.querySelector<HTMLElement>('.onemark-tree-row')!;
    expect(first.dataset['kind']).toBe('folder');
    const names = Array.from(document.querySelectorAll('.onemark-tree-name')).slice(0, 3).map((n) => n.textContent);
    expect(names[1]).toBe('note-00000.md');

    tree!.remove();
    console.log(`[floor] 10k-tree mount median: ${median.toFixed(1)} ms (browser arbitration pending, ADR-0030/ADR-0016)`);
  });
});
