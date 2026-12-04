# REPORT — CHAT B4 (Live view widgets decision, frontmatter/export, 2xt closure)

Worktree: `/Users/adhamhaithameid/Desktop/code/onemark/.worktrees/live-view` (branch `work/live-view`, tip `7a0e122`). All changes are uncommitted. The coordinator commits. No git writes were made (a bead `close` on `onemark-2xt` was performed with `bd`, as the brief explicitly instructed).

## Beads worked (in brief order)

| Bead | Scope shipped | State |
|---|---|---|
| `onemark-76u.13` | ADR-0032 decision + Live view implementation: task checkbox widgets, quote bars, bullets/tables stay raw | Done, notes updated, **ready to close** |
| `onemark-76u.9` | Frontmatter panel (flat keys, block-preserving), standalone-HTML export, PDF via print stylesheet | Done, notes updated, **ready to close** |
| `onemark-2xt` | Retitled with the corrected diagnosis and CLOSED (fix landed in the 9f191cd/92aedbf wave; 7/7 re-verified today) | **Closed** (brief instructed close if the fix is in) |

## Files changed and why

Under the worktree: 4 modified files, 4 new files. Nothing outside `apps/web/` and one docs page. No new dependency (PDF via print; the checkbox widget needs no package — `@lezer/markdown`'s `TaskList` was already in the store as a transitive of the pinned direct dependency).

**Modified**

- `apps/web/src/live-view/liveView.ts` — the ADR-0032 decoration branches: `TaskMarker` ranges become checkbox widgets; plain `Blockquote` lines get the neutral `ol-quote` bar (alerts keep their colored branch and win); `atomicRangesOf` now also treats widget ranges as atomic; `ol-quote` + checkbox theme rules; `liveView()` installs the Mod-L toggle keymap.
- `apps/web/src/live-view/extensions.ts` — `TaskList` joins `liveMarkdownExtension` (the parser the editor, the gate and the tests share); new `TaskWidget` (`Decoration.replace` widget: real `<input type=checkbox>`, click → `toggleTaskMarkerAt`, `eq` by checked+pos, `ignoreEvent` false so editor gestures still work).
- `apps/web/src/workspace.ts` — `exportHtml()` (standalone HTML of the current preview: sanitised body + inline theme CSS from the theme link's `cssRules`, graceful unstyled fallback) and `print()` (`window.print()`); frontmatter panel lifecycle (mounted in the editor pane only while the document has a closed frontmatter block and `editing` is on; refresh skips while the panel holds focus).
- `apps/web/src/styles.css` — `@media print` rules: toolbar/editor hidden, preview forced visible and full-width from any view (PDF = print of the rendered preview).
- `apps/web/index.html` + `apps/web/src/main.ts` — Export HTML (Blob download named after the document) and Print/PDF buttons.

**New**

- `docs/adr/0032-live-view-widgets.md` — the decision: task checkboxes = widget (stock `TaskList`, one-character toggle), quote bars = line decoration, bullets and tables stay raw in v2 (bullets are load-bearing structure for the 76u.4 Enter/Tab commands; tables' column geometry is not in the Lezer tree; reading happens in Read view). Numbered 0032 to clear the in-flight 0028–0030 (rust-render) and 0028-pending-renumber (storage-v2). Reversibility: each row is one decoration branch.
- `apps/web/src/live-view/widgets.ts` — `toggleTaskMarkerAt` (rewrites exactly the ` `/`x` character; refuses non-marker text — fail closed) and the Mod-L keymap (toggles the cursor line's task state).
- `apps/web/src/frontmatter.ts` — `parseFrontmatter` / `setFrontmatterValue` (rewrite-or-append inside an EXISTING closed block; nested YAML untouched; never creates a block), `buildStandaloneHtml`, `createFrontmatterPanel` (labeled inputs per flat key + add-key row; edits are one-line document changes through the editor, so dirty state and undo behave like typing; refresh never steals focus).
- `apps/web/test/live-view-widgets.test.ts` (8 tests), `apps/web/test/frontmatter-export.test.ts` (10 tests).

## Design decisions worth knowing

1. **The ADR numbering takes 0032**, avoiding a three-way collision: 0028–0030 exist on the in-flight rust-render branch, and chat A2's storage-v2 branch carries a 0028 the coordinator must renumber (flagged in that branch's report).
2. **TaskList joins the shared parser config**, so the agreement gate (`76u.12`) exercises it too — it moved no top-level block, gate green with no threshold change.
3. **The checkbox is atomic.** Its range is in `atomicRangesOf`, so the caret never lands inside a replaced marker; the click handler is wired through `toDOM`'s live view reference (no globals).
4. **The frontmatter panel never restructures YAML.** Only flat `key: value` lines are surfaced; appends land at the block's end; a document without a closed block gets no panel and no auto-created block.
5. **PDF is print.** A `@media print` stylesheet turns any view's print into the rendered preview — the brief's "no new heavy dependency" rule, kept.

## Commands run and exit status

Binaries by absolute path (`pnpm` only via `corepack`; the shell CWD reset re-verified the need for explicit `cd` per command).

| Command | Result |
|---|---|
| `vitest run test/live-view-widgets.test.ts` (before implementation) | exit 1 — unresolved import (TDD red) |
| same after fix cycles | **8/8** (first run 2 failed: missing `TaskWidget` import in liveView.ts; then the test harness lacked the `liveView()` plugin that places the widget DOM) |
| `vitest run test/frontmatter-export.test.ts` (before → after) | exit 1 (unresolved import) → 7/10 → **10/10** (off-by-one in the frontmatter separator fixed) |
| `vitest run test/` (apps/web, excluding e2e) | **116 passed / 116** — three consecutive green runs; agreement gate green with the TaskList parser change (no threshold movement) |
| `tsc --noEmit` (apps/web) | exit 0 |
| `vite build` + `node scripts/check-bundle.mjs` | exit 0 — **M6 gate ok: 0.95 MB / 2.00 MB** (entry 483 KB, +1 KB glue; live-view stays lazy) |
| `vitest run test/workspace.test.ts` (2xt re-verification) | **7/7** |

## Beads

**Ready to close:** `onemark-76u.13`, `onemark-76u.9` (claimed, notes updated).

**Closed this session:** `onemark-2xt` — retitled ("…missing master grammar pre-warm; fixed") and closed with the evidence: the fix shipped in the 9f191cd/92aedbf wave, `workspace.test.ts` 7/7 re-verified today. (The brief explicitly authorized the close.)

## Known gaps, risks, blast radius, rollback

**Not verified (honest):**

- The checkbox on a real touch device (the 76u.10 iPad/Android checklist covers it; jsdom proves the click → one-character rewrite only).
- PDF output quality in a real print dialog (jsdom only proves the `window.print` delegation; the print stylesheet is CSS, not verified on paper).
- Standalone HTML in a browser with the vendored theme (the CSS inlining reads `cssRules` from the theme link; jsdom has no sheets, so the styled-file path is verified by tsc + code review, the unstyled fallback by tests).
- Mod-L on non-mac keyboards in real browsers (binding is `Mod-l`; jsdom platform quirks as documented in editing.test.ts).
- The ADR-0032 numbering (0032) is provisional until the coordinator confirms the final numbers of the in-flight branches.

**Risks:** the TaskWidget `pos` is captured at decoration build time; a document edit one keystroke before a click re-builds decorations first (CM re-renders plugins on doc change), so the drift window is guarded by `toggleTaskMarkerAt`'s fail-closed text check. The frontmatter panel rebuild is skipped while focused — if the document changes under an open panel from OUTSIDE (watcher reload), the panel can show one stale value until the next render.

**Blast radius:** `apps/web` + one ADR page. Parser config change (TaskList) is covered by the agreement gate (green, unchanged numbers). Viewer entry +1 KB glue; budget 2 MB.

**Rollback:** `git checkout -- apps/web/src/live-view/liveView.ts apps/web/src/live-view/extensions.ts apps/web/src/workspace.ts apps/web/src/styles.css apps/web/index.html apps/web/src/main.ts` and delete `docs/adr/0032-live-view-widgets.md apps/web/src/live-view/widgets.ts apps/web/test/live-view-widgets.test.ts apps/web/test/frontmatter-export.test.ts`. The `editing` option gates the panel; without it, removing the files alone restores pre-B4 behavior.
