# Live view spike (`onemark-76u.1`)

Prototype and measurements for [ADR-0027](../../../../docs/adr/0027-live-view-lezer-decorations.md). Spike code. It does not gate CI and it is not part of the app build.

| File | Job |
|---|---|
| `liveView.ts` | The prototype: CodeMirror decorations over the Lezer tree. Exports `buildLiveDecorations` and `liveView`. |
| `liveView.spike.ts` | 7 tests: marker hiding, reveal scope, text never changes, unsure links, frontmatter. |
| `agreement.ts` | Compares Lezer and comrak on the golden corpus. |
| `diag.ts` | Explains the link and frontmatter differences found by `agreement.ts`. |
| `bench.ts` | Timing: parse, incremental reparse, decoration build. |
| `probe.ts` | Prints both trees for one sample. Shows byte and UTF-16 offsets. |
| `index.html`, `demo.ts` | A browser demo with a reveal-scope switch. |

## Run it

Run from the repository root. Call `tsx` and `vitest` directly. `pnpm exec` hung on the author's machine.

```bash
node_modules/.bin/tsx apps/web/spikes/live-view/agreement.ts
node_modules/.bin/tsx apps/web/spikes/live-view/diag.ts
node_modules/.bin/tsx apps/web/spikes/live-view/bench.ts
```

```bash
cd apps/web && ../../node_modules/.bin/vitest run -c spikes/live-view/vitest.spike.config.ts
```

Start the demo, then open `http://localhost:5173/spikes/live-view/index.html`:

```bash
cd apps/web && node_modules/.bin/vite --port 5173 --strictPort
```

> [!NOTE]
> `syntaxTree(state)` returns the old tree until the state updates, even after `ensureSyntaxTree` runs. `bench.ts` syncs the state and fails if the tree does not cover the document. The first version did not, and it timed a partial tree.
