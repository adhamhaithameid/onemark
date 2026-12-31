# Changelog

All notable changes to OneMark are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Added
- Two buttons at the top of a note show and hide the library and the note list, each on its own. On a Mac the keys are Ctrl+Cmd+S and Ctrl+Cmd+L; elsewhere they are Ctrl+Alt+S and Ctrl+Alt+B.
- The GitHub Pages address now shows one page with every link of the project. The app there stays at `/app/`, so notes in the browser stay too.
- Quick notes: a board of coloured cards for short notes. Press Cmd+Shift+J or Ctrl+Shift+J. Filter by colour, write on a card in its place, tick a task, or open a card as a note. Each card is a Markdown file in the folder Quick Notes.
- Nine more sets of colours: Catppuccin, Dracula, Everforest, Gruvbox, Nord, One, Rosé Pine, Solarized and Tokyo Night. All 14 have a light and a dark side.
- Your own themes: choose three colours for each side, and OneMark makes the others so that the text stays readable. Export a theme as a file, and add one from a file.
- Two more styles for the app: Liquid Glass and Material 3. They work with every theme.
- Word suggestions: the rest of a word, or the next word, in grey. Tab takes it. They are learned from your notes, on your device. Settings turns them off.
- Voice typing: Cmd+Shift+M or Ctrl+Shift+M. OneMark uses the speech recognition on the device when there is one, and asks before it uses a service.
- Links for the Shortcuts app and Siri: `onemark://quick-note?text=…`, `onemark://daily`, `onemark://new` and `onemark://open?note=…`. See docs/shortcuts-and-siri.md.
- The installed web app offers New quick note, New note and Daily note when you hold its icon.
- The library: drag its edge or use the arrow keys on it to change the width. Tab stops once in it; Home, End and the first letters of a name find a row. Open and closed groups stay after a restart.
- One switch for the view of a note: Read, Edit, Side by side. Edit opens the finished page or plain Markdown: see More actions.
- In the desktop app: Open file… and Add Markdown files… in the menu of the library, and files that you drop on the window. On phones: Add Markdown files….
- The first screen offers what to do. Without a folder, New note makes the folder OneMark in your documents, so no note is lost.
- Export on phones: the save dialog of the system asks where the file goes. Several notes become one ZIP file.
- A note in its own window, in the browser and on computers: right-click the note, then Open in new window. Links and images work there, and all windows show the newest text.
- Trash inside the app, in the browser and on phones: a deleted note or folder waits there until you empty it, and goes back to its place. In the browser a delete was final after a few seconds. On a computer the trash of the system stays in use.
- Find in a note in Read: Cmd+F or Ctrl+F, or pull the note down with a finger. It also finds text at the far end of a big note. Press the keys twice for the search of the browser.
- Drag the corner of a picture in Live to change its width, or use the arrow keys on the corner. The note gets `<img width>`, which GitHub shows too; an Obsidian embed keeps its own form.
- On a tablet, a swipe with one finger hides and shows the columns.
- Export as Word (DOCX), book (EPUB) and picture (JPG), for one note or several: More actions, then Export. Pictures and diagrams are inside the file. A picture from the web becomes a link.
- Colours: GitHub, Paper, Forest, Ink and High contrast, each with a light and a dark side. The text of a note can use any font of the device, by its name.
- Keys for each part of the panel (contents, links, details), and for Pinned, Archive and the first four tags.
- Plugins that were made for Obsidian, in a closed box: no network, and only the notes that you allow. Commands, the editor, notes, settings, lists, menus and windows with fields work. Views of their own do not. See Settings, then Plugins.
- A rename or a move of a note or folder repairs the links to it and from it, in `[[wiki]]` and `[text](url)` form.
- Tags can be renamed or removed in every note: right-click a tag, or press it long on a phone.
- Search operators: `tag:`, `#`, `path:`, `file:`, `title:`, `content:`, `task-todo:`, `task-done:`, `"exact words"`, `-not` and `OR`.
- Several notes can be exported as HTML at once: select them, then use the Export button. In the desktop app the export asks where to save; it did nothing before.
- A note can be pinned inside one tag only: open the tag, then right-click the note.
- A table can be copied as HTML, and the space between paragraphs is a setting.
- Drag a list item by its bullet, number or task box in Live. Its sub-items go with it, and numbered lists keep counting.
- Archive: notes in the folder `Archive` stay files, and no list or search shows them until you open it.
- The browser remembers the folders that you opened (Chrome and Edge). On Windows and Linux, a file opens in the app that already runs.
- Embeds: `![[Note]]`, `![[Note#Heading]]` and `![[picture.png|300]]`. Daily notes, templates and emoji completion.
- Canvas: cards with text, notes, images and links, groups, and lines between them. The files are JSON Canvas, as in Obsidian.
- Text size and line height, notes protected from changes, and the panel shows notes that name this one without a link.
- Several notes at once: pin, move or delete them, with Undo. Pinned tags, a Pinned list, and one tag as the workspace of the app.
- Table tools: add, delete and align rows and columns, go from cell to cell, copy as CSV.
- Live draws tables, images, diagrams and formulas until the cursor enters. A click on a table cell goes to its text.
- Fold headings and nested lists, typewriter mode, dates in the `/` menu, and keys for footnotes, code blocks, lines, tables and tasks.
- Navigation in the way of Bear: Back and Forward, one, two or three columns, a swipe on a row for Pin and Delete, two fingers for the last note, and keys for the lists.
- Graph view: every note and link as a picture, for the library or around one note. Mouse, touch and keyboard.
- `<picture>` with a light and a dark version. The app never changes the pixels of an image.

### Fixed
- Speed in a big folder: a save, a new note or a change on disk reads that note only. Before, each one read the whole folder, more than once. A new note no longer waits for that.
- In the installed app the editor had no styles, so the text fell below its line numbers in Edit and Split. The app blocked them by its own security rule.
- A change of the view keeps the place: the line that you read or write stays at the same height. From Read, Edit started at the top of the note.
- Live draws the headings and lists again after a change of the width.
- A big folder, such as the desktop, opens: OneMark stays out of build folders, a folder that it may not read does not stop it, and it says that it reads. An error shows as a message.
- After an export, the message names the folder, and Show the file opens it. It named the file twice before.
- The library shows folders with notes and empty ones, and not each folder of code.
- The lock showed on every note. Now only a protected note has it.
- A window with one file shows changes by other programs at once. Two such windows no longer share one recovery file.
- In the browser, a second note goes to the archive, and a folder can be renamed, moved and duplicated. OneMark took a folder that was there for an error.
- A folder opened in the browser no longer shows hidden folders, such as `.obsidian`.
- A change of the columns or another setting no longer draws the open note again.
- An exported page keeps the colours of its code.
- The command palette, Quick Open and Settings open again right after they closed. A press in that moment was lost.
- Android: a quick tap on Pin or Delete after a swipe works. The browser took the swipe for a scroll and ignored the tap.
- A new table after text gets the empty line that it needs. Without it, it was part of the paragraph.
- Diagrams are readable in the dark theme: their text was light on light boxes.
- A small note with a wide table no longer uses 181 MB.
- The desktop app lists `.markdown` files too.

### 2026-12-23: one interface on every platform (ADR-0036)

**Added**
- One interface for web, desktop and phones: library, note list, and a note with Read and Edit.
- `onemark-index` (Rust): titles, snippets, nested `#tags`, `[[wikilinks]]`, backlinks, open tasks and search. Native in Tauri, WASM on the web.
- `[[` and `#` completion, clickable tasks, images from the library, pins, undo after delete, contents and backlinks panel.
- GitHub's toolbar in GitHub's order, and a link when a URL is pasted over text.
- Files opened from Finder or Explorer get their own window.
- App icon. CI builds for Windows, Linux, iOS and Android.

**Fixed, data loss**
- Saving `docs/README.md` wrote over the `README.md` at the root, and never saved the nested file.
- Undo right after opening a note emptied it.
- Text in a new tab, or in a web workspace, could not be saved.
- A change by another program reloaded only the last opened tab.

**Fixed**
- Desktop: the page stayed blank (`onemark-76u.5.3`); copy and paste did not work; Cmd+P did nothing; file watching was never compiled in.
- Every formula showed twice. Code had no colours.
- The system's dark theme was ignored at the start.
- A second heading level added a second marker.

**Security**
- The webview no longer chooses which folder a file command works in. Rust keeps the list of opened folders.

**Campaign 2026-09-20/21 — v0.1.0 shipped; M2 underway.** First push in project history; CI green; golden corpus frozen with a real M5 number; design system landed; deploy pipeline live; perf ladder rungs 1–2 shipped.

### Added — 2026-09-21 (wave 3: M2 started, rung 2 shipped)
- **M2 GO + tasks 2.1–2.2** — the author accepted the Xcode license; `src-tauri`
  compiles (`cargo check`/`cargo test` green). Native comrak exposed to the
  shell as `parse_markdown`, with in-shell determinism tests asserting the
  native AST against the shared contract fixtures (mirror-rot guard reads the
  dump manifest). ADR-0020 upgraded to GO. Remaining M2 ticketed
  (`OneMark-11y`, `OneMark-pws`, `OneMark-8uh`).
- **Perf ladder rung 2 — chunked sanitisation** — `renderToUnsafeBlocks` emits
  top-level blocks; each is sanitised independently and reassembled with the
  renderer's block discipline. Byte-equivalence with whole-string sanitisation
  proven across the ENTIRE CommonMark + GFM corpora. Arbitrated live:
  **M1b 27.4 s → 9.5 s (−65%, super-linear term broken)**, M1a 411 → 310 ms.
  Worker returns blocks; workspace sanitises chunked.
- **Sanitiser host policy hardened** — guard tests exposed that happy-dom's
  chunked output can carry a `javascript:` residue past the DOM walk in an
  encoded form; happy-dom is now refused **by name** as an unsupported
  sanitiser host (linkedom was already refused via the support check).
  Sanitisation runs only on complete DOMs, full stop.

### Added — 2026-09-20 (wave 2: perf ladder rung 1, fail-closed sanitiser, E2E, robustness)
- **Security hardening (ADR-0022)** — DOMPurify **silently no-ops on linkedom** and
  **reports support yet passes scripts on happy-dom**; either would be an XSS hole in a
  worker. `sanitiseHtml` now fails closed: throws when DOMPurify reports no support, and
  re-parses its own output with the host DOMParser to walk for forbidden elements,
  `on*` handlers and `javascript:` URLs (DOM-precise — a string regex false-positived on
  legitimately escaped attribute text). Guard tests pin all three hosts.
- **Perf ladder rung 1** — parse + render + Shiki highlighting moved into the worker;
  the main thread only sanitises (complete DOM, fail-closed) and hydrates math.
  Bundle 0.67 → 0.95 MB of the 2 MB budget (the worker carries the renderer).
- **E2E suite (P6)** — five real-Chromium flows against the built bundle via
  `vite preview`: boot/split view, type→live preview, theme toggle (data-theme +
  token re-render), paste import, save→OPFS byte round-trip. Wired as a blocking CI job.
- **UTF-8 robustness suite (P5)** — BOM, CRLF, RTL, CJK, ZWJ emoji sequences,
  combining marks, 100K-char lines, and all combined. Found + fixed: the safe path
  now strips C0 control characters like GitHub's pipeline.
- **Coverage thresholds (P6)** — v8 provider with floors: engine 85% lines
  (browser-only loaders excluded — covered by the WASM round-trip gate), renderer 93%,
  storage 94%; `test:coverage` scripts.

### Added — 2026-09-20 (campaign: backup, corpus, M5, design, deploy)
- **Repo backup (P0)** — the entire Rust engine, CI, workspace manifests, README and
  license were untracked on a single disk. Committed one logical change at a time,
  pushed, tagged `v0.1.0-alpha`. CI green (4/4 jobs) on first run in history.
- **Golden corpus (P3, `OneMark-b5r`/`OneMark-911` closed)** — 74 documents frozen by the
  seeded OQ-1 rule from a committed 249-candidate pool mined out of 38 real repo trees
  (blob-size aware, 5–200 KB band, real commit SHAs). Goldens fetched from
  `POST /markdown` with `gh auth token`. **M5 parity: 100.00% of 49 gated documents**,
  with 25 known-gaps excluded *with reasons* (frontmatter oracle divergence, @mentions,
  issue-link shortening, math delimiters, footnote pipeline, raw-HTML sanitiser
  boundaries).
- **Normalizer R7–R28** — 22 new named rules, each with a test, discovered by triaging
  every corpus diff: API link chrome (`rel=nofollow`), camo metadata, image style
  stamping, linguist-tokenisation collapse (R10), code-block trailing newlines (R11),
  `notranslate`, ARIA roles, presentation wrappers around lone images, accessibility
  tables, hovercard/data chrome, raw ids, task-list class vocabulary, sanitised raw-HTML
  classes, block-level lone images, http→https upgrades, legacy table attributes,
  colgroup, `abbr` unwrap, empty/attribute-less anchors, checkbox chrome.
- **Renderer GitHub parity** — safe path renders soft breaks as `<br>` (GitHub .md
  behaviour; conformance raw path untouched); mermaid fences emit GitHub's
  `<pre><code class="language-mermaid">` pre-hydration shape, hydration swaps the pre
  for strict-mode SVG.
- **Web app fixes** — the Shiki token stylesheet had never been injected (highlighted
  code rendered unstyled); rendering now passes the resolved theme (dark mode previously
  rendered light tokens) and theme switches re-render code spans.
- **Design system (P2)** — `@onemark/design-tokens`: `tokens.json` single source →
  generated CSS custom properties + typed TS; brand `#c8412d` with a designed dark-mode
  shift; WCAG contrast asserted in tests (42). Prototype gallery in `design/prototypes/`
  (app shell, marketing hero, components, typography/motion) awaiting author validation.
  ADR-0017.
- **Deploy pipeline (P4)** — `.github/workflows/deploy.yml`: GitHub Pages via
  actions/deploy-pages at `/onemark/app/`, M6 bundle gate re-enforced before upload;
  `scripts/perf-arbitrate.mjs` arbitrates the M1a/M1b budgets in real Chromium per
  ADR-0016. CI web job now runs the M6 bundle gate on every push.
- **Fidelity report template** — `.github/ISSUE_TEMPLATE/fidelity-report.yml`: markdown
  source + GitHub reference URL + platform; every real divergence triages into
  parse/render/present and becomes a regression fixture.

### Added — 2026-08-22 (M1b runner + gates)
- **Normalizer R1–R6** (`fidelity/src/normalize.mjs`, OQ-2): parse5 structural diff;
  12 tests, each rule named for its GitHub artifact
- **M5 diff runner** (`fidelity/src/diff.mjs`): renders ours through the real safe path
  (jsdom DOM supplied), normalizes both sides, ≥ 98% gate; mechanics proven offline
- **Golden fetcher** (`fidelity/src/fetch-goldens.mjs`): `POST /markdown`, GITHUB_TOKEN
  required, rate-limit-aware, manifest frozen at fetch — awaiting the author's corpus run
- **Perf floor** (`bench/test/perf-floor.test.ts`) + **[ADR-0016](docs/adr/0016-perf-budgets-arbitrated-in-browser.md)**:
  Node/jsdom cannot arbitrate M1a/M1b (~1.6 s @ 100 KB render+sanitise; super-linear
  scaling; 250 KB OOMs a 2 GB heap). Budgets move to browser arbitration at deploy
- **M6 bundle gate** (`scripts/check-bundle.mjs`): initial payload **0.67 MB / 2 MB** gzipped

### Added — 2026-08-22 (M1a render layer complete: tasks 1.5–1.8)
- **Task 1.5 — Shiki highlighting** (`src/highlight.ts`): grammars + github-light/dark
  themes bundled statically; adapter handed to the renderer via options, so the
  conformance path stays byte-exact. Token colours ship as `tk-*` classes plus a
  generated stylesheet — inline styles would be stripped by the sanitiser allowlist
- **Task 1.6 — KaTeX math**: renderer emits inert `onemark-math` placeholders;
  `renderToSafeHtml` hydrates them with bundled KaTeX *after* sanitisation
  (`trust: false`; hostile `\href` renders in KaTeX's error colour, never a live link)
- **Task 1.7 — Mermaid**: ```mermaid fences render as inert escaped-text divs;
  `hydrateMermaid()` runs the bundled mermaid at `securityLevel: 'strict'`.
  Chromium test proves offline SVG with zero network requests
- **Task 1.8 — GitHub specifics**: alert nodes emit `markdown-alert` divs matching the
  vendored CSS; GitHub-style `user-content-` heading anchors on the safe path (raw
  path stays byte-exact for conformance); gemoji shortcodes (1913) replaced in text
  nodes only; flat YAML frontmatter renders as GitHub's key/value table
- Screenshot baselines consciously re-baked ([ADR-0015](docs/adr/0015-present-layer-verified-by-assertions.md))
  after 1.8: reference fixture now covers frontmatter table, styled alerts and emoji

### Added — 2026-08-22 (task 1.4 + open questions closed)
- **Task 1.4 — GitHub Markdown CSS, light and dark** (`packages/renderer/css/`): vendored
  from `github-markdown-css@5.8.1` (MIT) via `scripts/vendor-github-css.mjs`
  - **ADR-0015** — present-layer fidelity verified by assertions, never by eye:
    structural + pinned-reference-value tests run in the default suite
    (`test/theme.test.ts`, 8 tests); screenshot pixel-diff against committed baselines
    runs opt-in (`pnpm --filter @onemark/renderer test:visual`)
- **OQ-1 resolved** — golden-corpus selection rule: deterministic, seeded, stratified,
  committed manifest, frozen (PRD §12)
- **OQ-2 resolved** — HTML normalization rules R1–R6, structural DOM diff via parse5,
  each rule named after the GitHub artifact it neutralises; anything else counts as a
  real difference (PRD §12)
- **OQ-5 resolved** — OPFS library is a recent-files store, not a managed library (PRD §12)
- `fidelity/package.json` + `src/spec.mjs` — `pnpm spec` now verifies corpus integrity
  (CommonMark 652 · GFM gated 22 · XSS 93)

### Fixed — 2026-08-21 (security audit + hardening, [ADR-0014](docs/adr/0014-sanitiser-v2-profile-free-allowlist.md))
- **Dead allowlist config** (`packages/renderer/src/sanitize.ts`): `USE_PROFILES` overrode
  the curated `ALLOWED_TAGS`/`ALLOWED_ATTR`, so DOMPurify's broad default HTML profile
  governed — `<audio>/<video>/<track> src`, `<marquee>`, `tabindex`, `download` survived.
  Removed; the curated allowlist is now the single source of truth. Guarded by
  `allowlist.test.ts` (verified to fail when the defect is reintroduced).
- **`data:image/svg+xml` bypass via raw HTML** (`packages/renderer/src/sanitize.ts`):
  the URL policy only covered AST link/image nodes; raw HTML skipped it. An
  `afterSanitizeAttributes` hook now applies the same policy to every URL regardless of
  origin, so both paths agree.
- **Safe path could be disarmed** (`packages/renderer/src/safe.ts`):
  `SafeRenderOptions` extended `Partial<RenderOptions>`, so `{ urlPolicy: false }`
  compiled. It now `Omit`s the key and `renderToSafeHtml` forces `urlPolicy: true`.
- **WASM stack-exhaustion DoS** (`crates/onemark-engine/src/lib.rs`): AST conversion
  recursed over attacker-controlled depth; wasm32's 1 MB stack trapped with
  `memory access out of bounds` and left the module **permanently dead** for all later
  parses. `convert()` is now iterative, with a deliberate `MAX_DEPTH = 400` product limit
  emitting a visible `truncated` marker node. Regression-tested in
  `packages/engine/test/robustness.test.ts` + `crates/onemark-engine/tests/parse.rs`.

### Added — 2026-08-21 (hardening, continued)
- XSS corpus expanded **49 → 93 vectors** (`fidelity/xss/corpus.json`);
  **93/93 blocked, 68/93 confirmed live unsanitised** through the unsafe path
- Real-browser security matrix via Playwright (WebKit 26.5 / Chromium 151 / Firefox 153):
  sanitised path **0 failures, 0 script executions** across all three engines

### Added — 2026-08-18 (M0 foundation)
- `crates/onemark-engine` — wraps `comrak` behind OneMark's own AST contract (ADR-0002)
- `crates/onemark-wasm` — wasm-bindgen boundary exposing both transport designs
- `packages/engine` — the `MarkdownEngine` TypeScript interface, AST types, runtime validator
- Cross-language contract fixtures: the Rust engine emits them, TypeScript asserts against them
- CommonMark 0.31.2 spec runner — **652/652, 100.00%**, blocking below 99% (M3)
- `transport_bench` harness answering OQ-4
- CI: fmt, clippy, Rust tests, wasm32 build, typecheck, TypeScript tests, fixture-drift gate
- pnpm + cargo workspaces, `rust-toolchain.toml` pinned to 1.84.0

### Added — 2026-08-18 (M1.1)
- `packages/renderer` — AST → semantic HTML, modelled on `cmark`'s reference formatter
- CommonMark suite re-pointed at OneMark's own render path: **652/652 = 100.00%** (M3)
- NFR-4 semantic-HTML tests: no `div`/`span` emitted across the whole spec corpus

### Added — 2026-08-18 (M1.2)
- GFM extension rendering: tables (with column alignment), task lists, strikethrough, footnotes
- GFM's "Disallowed Raw HTML" tagfilter — render-layer, as the spec defines it
- `fidelity/spec/gfm-0.29.json` + `scripts/vendor-gfm-spec.mjs` — **GFM extensions 22/22 = 100.00%** (M4)
- Footnote tests using comrak's own formatter as an in-process oracle (tech spec §8, level 3)

### Added — 2026-08-18 (M1.3)
- `packages/renderer/src/sanitize.ts` — DOMPurify behind OneMark's own `Sanitizer` interface
- `packages/renderer/src/url-policy.ts` — context-aware scheme allowlist (`data:` differs for
  link vs image; `data:image/svg+xml` refused)
- `renderToSafeHtml` — the shipping render path. `renderToUnsafeHtml` remains for the
  conformance suites only
- `fidelity/xss/corpus.json` — 49 attack vectors; **49/49 blocked**, and **38/49 confirmed live**
  through the unsanitised path, so the gate demonstrably fails when the control is removed
- **ADR-0013** — wrap a proven HTML sanitiser; do not write one

### Changed — 2026-08-18 (AST contract)
- **`footnote_reference` no longer carries `ref_num`.** comrak assigns footnote numbering
  during rendering, not parsing, so the field was always `1` — authoritative-looking and
  wrong. Numbering is now computed by `packages/renderer` from document order of first
  reference, which is where it belongs.

### Resolved — 2026-08-18
- **OQ-3** — GitHub alerts are parser-layer in `comrak`, emitted as typed `Alert` nodes
- **OQ-4** — AST-as-JSON costs ~2× the M1 budget at 5 MB and produces a 16.9× payload

- **OQ-6** — raised and resolved the same day: the 5 MB / 200 ms metric was ~50× the real
  workload and unachievable on any transport design

### Changed — 2026-08-18
- **ADR-0012** — the latency budget is scoped to real documents. M1 becomes M1a (100 KB
  < 100 ms), M1b (1 MB < 500 ms) and M1c (5 MB must not block the UI thread).
  **ADR-0005 is preserved:** the AST remains the contract.
- Toolchain pinned to Rust 1.97.1 via `rust-toolchain.toml`

### Added — 2026-08-16 (architecture session)
- Full documentation set: Brief, PRD, Technical Spec, Build Plan, Learning Roadmap
- 11 Architecture Decision Records covering every decision, with rejected alternatives
- `HANDOFF.md` for resuming work after a gap
- Repository created — public, PolyForm Noncommercial 1.0.0

### Decided — 2026-08-16
- `comrak` as the single shipped engine; `cmark-gfm` retained as a test oracle only
- Tauri v2 as the single runtime across all six platforms
- Split-view editor for v1; inline live preview deferred to v2
- GFM-only dialect for v1; Obsidian-compatibility profile deferred
- Web ships first; macOS second

### Context — 2026-06-02 (initial scoping)
- Problem framed: markdown renders differently everywhere; GitHub's fidelity exists only inside github.com
- Open questions recorded for the follow-up session

---

*Milestone completions will be recorded here as they land. See [`docs/04-Build-Plan.md`](docs/04-Build-Plan.md).*
