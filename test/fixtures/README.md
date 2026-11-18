# Test fixtures (onemark-xhu.3, onemark-xhu.6)

Two kinds of fixture live here:

1. **Committed corpus** — `hostile-md/`: tiny hostile markdown documents,
   checked in verbatim. Every file stays under 8 KiB and the whole corpus
   under 64 KiB.
2. **Generated trees** — everything else. `scripts/gen-fixtures.ts` builds
   them on demand into any `--out` directory, so the repository never
   carries megabytes of test data.

All generators are deterministic (fixed-seed PRNG, no clocks in content)
and idempotent (a re-run into the same `--out` reproduces byte-identical
files), which the smoke test
(`packages/storage/test/fixtures.smoke.test.ts`) proves by comparing two
runs.

## The committed corpus

| File | Hostile content | Marker |
| --- | --- | --- |
| `hostile-md/xss-vectors.md` | script/svg/iframe/object/embed tags, onerror/onload/onclick handlers, javascript:, vbscript:, data:, entity-encoded schemes, tracking pixel, style url leak | `<script`, `onerror=`, `javascript:` |
| `hostile-md/idn-homoglyph.md` | Cyrillic homoglyph hosts, fullwidth full stop | a `\p{Script=Cyrillic}` codepoint plus `https://` |
| `hostile-md/unclosed-tags.md` | unclosed `<b>`/`<i>`/`<div>`, unclosed ```` ```ts ```` fence, unterminated table and quote | `<b>`, ```` ```ts ```` |
| `hostile-md/rtl-bidi.md` | U+202E / U+202C bidi overrides in account, filename and path strings | U+202E |
| `hostile-md/frontmatter-abuse.md` | unterminated string, unclosed array, double frontmatter block, over-indented key, overflow integer | starts with `---` |
| `hostile-md/html-comment-nesting.md` | nested comments, unclosed comment, conditional comment with script | `<!--` |

## The generators

Run from the repo root:

```sh
node_modules/.bin/tsx scripts/gen-fixtures.ts <subcommand> --out=<dir> [flags]
```

| Subcommand | Flags (defaults) | Produces | Consumers |
| --- | --- | --- | --- |
| `vault-large` | `--out` | `vault-large/`: 584 folders, exactly 1000 notes, max depth 3 (24 areas × 13 topics + 248 leaf folders), seeded content | folder-tree virtualisation (4mr.2), workspace flows |
| `vault-huge` | `--mb=5`, `--out` | `vault-huge/huge-note.md`, one markdown file of the requested size (±2 KiB) | large-document render/save paths |
| `folder-deep` | `--depth=200`, `--out` | `folder-deep/deep-001/…/deep-NNN/note.md` chain | path handling, tree depth guards |
| `folder-symlink-loop` | `--out` | `folder-symlink-loop/` with `a → b → a` symlink cycle and `keeper.md` | symlink-safe traversal (TM-006) |
| `binary-named-md` | `--out` | `binary-named-md/notes.md` — PNG magic bytes under a `.md` name | sniffing, decoder error paths |
| `folder-100k` | `--scale` (opt-in), `--out` | `folder-100k/`: 100 fans × 1000 tiny files = 100,000 files | 10k/100k-file perf budgets (7et.4); refused without `--scale` |
| `table-huge` | `--rows=100000`, `--out` | `hostile-md/enormous-table.md` with the requested rows (`col-c` cycles on `i % 7`) | table rendering, sanitiser throughput |
| `million-links` | `--links=1000000`, `--out` | `hostile-md/million-links.md` plus `million-links-targets/target-i.md` | link-policy and preview stress |

Counting note for `vault-large`: the smoke test expects `files=1000`,
`dirs=584`, max depth 3. The plan is 24 areas + 312 topic folders +
248 leaf folders = 584, and the 1000 files are spread 1–3 per folder by a
fixed stride, nudged round-robin (never below 1 per folder) to land on the
exact count.

## Rules for additions

- Generated, not committed: anything over a few KiB is a subcommand.
- Deterministic and idempotent, or the smoke test fails.
- New committed corpus files must be under 8 KiB and listed in the tables
  above with their marker; the smoke test enforces the size caps.
