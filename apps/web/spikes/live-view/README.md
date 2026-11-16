# Live view spike (`onemark-76u.1`)

Prototype and measurements for [ADR-0027](../../../../docs/adr/0027-live-view-lezer-decorations.md). Spike code. It does not gate CI and it is not part of the app build.

| File | Job |
|---|---|
| `liveView.ts` | The prototype: CodeMirror decorations over the Lezer tree. Exports `buildLiveDecorations`, `atomicRangesOf`, and `liveView`. |
| `liveView.spike.ts` | 10 tests: marker hiding, reveal scope, text never changes, unsure links, frontmatter, atomicRanges wiring, IME safety. |
| `agreement.ts` | Compares Lezer and comrak on the golden corpus. |
| `diag.ts` | Explains the link and frontmatter differences found by `agreement.ts`. |
| `bench.ts` | Timing: parse, incremental reparse, decoration build. |
| `probe.ts` | Prints both trees for one sample. Shows byte and UTF-16 offsets. |
| `index.html`, `demo.ts` | A browser demo with a reveal-scope switch. |
| `live-view.pw.ts`, `playwright.spike.config.ts` | Browser flows on Chromium and WebKit (onemark-76u.10). See "Browser flows" below. |

## Hardening (`onemark-76u.10`)

- `EditorView.atomicRanges` covers exactly the replace (hidden-marker)
  decorations. `atomicRangesOf` derives the ranges from the same decoration
  set, so the two never drift. Arrow keys, double-click and pointer selection
  treat each hidden marker as one unit and never stop inside invisible text.
- IME composition: the plugin rebuilds decorations on every doc change, also
  while `view.composing` is true. CodeMirror never maps plugin decorations
  across changes, so a deferred rebuild leaves stale ranges. CodeMirror's
  composition redraw then re-emits them at shifted positions; a replace
  decoration can cross a line break and the draw throws
  `RangeError: Decorations that replace line breaks may not be specified via
  plugins` (from `TileUpdate.emit` in `@codemirror/view`), followed by DOM
  corruption. Keeping the set fresh is safe: CodeMirror reuses the
  composition's own DOM and redraws only outside it.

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

## Browser flows (Chromium + WebKit)

`live-view.pw.ts` drives the demo page through the vite dev server on port
5200 and starts that server itself. Run from `apps/web`:

```bash
cd apps/web && node_modules/.bin/playwright test -c spikes/live-view/playwright.spike.config.ts
```

Projects: `chromium` and `webkit` (run one with `--project=chromium` or
`--project=webkit`). The spec covers: caret walks across hidden markers,
clicks beside a hidden marker, double-click beside a hidden element, typing
adjacent to hidden markers, four IME composition scenarios (next to a hidden
marker, inside the element, composition text that contains markdown markers,
and a selection jump mid-composition), and `keyboard.insertText`. Every
scenario asserts the exact visible text against `expectedVisible`, computed
in Node from `buildLiveDecorations` + `atomicRangesOf`.

The spec file name ends in `.pw.ts` on purpose: no vitest glob picks it up,
so the default `pnpm test` and the app's `test:e2e` stay untouched.

## Manual touch verification

Cannot be driven from this Mac. PENDING — run on a real iPad and a real
Android tablet. Use the demo page (`/spikes/live-view/index.html`), reveal
scope "element", unless the step says otherwise.

iPad (iPadOS Safari):

1. Tap between `l` and `d` of `bold`. Expected: the raw `**bold**` appears;
   the paragraph text does not change otherwise.
2. Tap on `text` in the same line. Expected: `**` pairs of `bold` hide; the
   word renders in the styled (bold) form.
3. Double-tap the word `bold`. Expected: the selection covers exactly
   `bold`; the handles sit on the `b` and the `d`; they never sit between
   two asterisks.
4. Drag a selection handle from inside the element outward past the
   trailing `**`. Expected: the markers reveal as the selection reaches the
   element; handles stay on visible characters; no caret jumps.
5. Tap the seam directly left of the `b` of `bold` (markers hidden first).
   Expected: the caret lands at the boundary of the hidden `**` (start of
   `b` or start of `**`), never between the two asterisks.
6. Switch the keyboard to Japanese kana. Place the caret left of `bold`.
   Compose `ました`, then commit. Expected: the composition bar behaves, the
   committed text reads `ました`, no duplicated or garbled characters, and
   the document text stays exact (check with "Show raw source").
7. Switch reveal scope to "block" and repeat steps 1 to 6 on the
   `> A quote with **bold** inside` line.

Android (Chrome, GBoard):

1. Repeat steps 1 to 6. GBoard composes aggressively; watch step 6 closest:
   the commit must land exactly once, and the view must not show repeated
   fragments (a symptom of the composition redraw bug described above).
2. With a Bluetooth keyboard attached, press the arrow keys across `bold`
   as in the browser flows. Expected: the caret stops only on visible
   characters.

Status: PENDING (no touch device in the development environment).
