# Dependency advisory ignores — tracking register

| Field | Value |
|---|---|
| Status | Active |
| Date | 2026-11-20 |
| Policy file | `deny.toml` (repo root, one file for both cargo roots — bead `onemark-5bw.3`) |
| Tracking bead | `onemark-k0p` |
| Expiry | Every ignore expires **2027-05-19** (6 months from write) |

## What this register is

`cargo-deny` fails the `security.yml` gate on any dependency with an open
RUSTSEC advisory. Nine transitive crates of the Tauri tree carry
*unmaintained* advisories — not vulnerabilities in code we call, but
advisories that say the crate has no maintainer. Each is ignored in
`deny.toml` with a dated, reasoned entry. This register is the readable
side of that: what is ignored, why it is safe to ignore, and what must
happen when the expiry fires.

**The rule** (from `deny.toml`'s own comment, bead `onemark-5bw.3`): an
advisory is a fidelity-and-safety change, never a chore. Ignores need a
dated, reasoned entry here *and* in the policy file; an ignore without a
tracking bead is a policy violation.

## The ignored crates

| Advisory | Crate | Arrives via | Expiry |
|---|---|---|---|
| RUSTSEC-2024-0370 | `proc-macro-error` | `gtk3-macros` (Linux portal stack) | 2027-05-19 |
| RUSTSEC-2025-0075 | `unic-char-range` | `tauri-runtime-wry` (titlecase path) | 2027-05-19 |
| RUSTSEC-2025-0081 | `unic-char-property` | `tauri-runtime-wry` | 2027-05-19 |
| RUSTSEC-2025-0080 | `unic-common` | `tauri-runtime-wry` | 2027-05-19 |
| RUSTSEC-2025-0100 | `unic-ucd-ident` | `tauri-runtime-wry` | 2027-05-19 |
| RUSTSEC-2025-0098 | `unic-ucd-version` | `tauri-runtime-wry` | 2027-05-19 |
| RUSTSEC-2026-0371 | `zbus_names` | `zbus` (Linux portal stack) | 2027-05-19 |
| RUSTSEC-2026-0370 | `zvariant` | `zbus` (Linux portal stack) | 2027-05-19 |
| RUSTSEC-2026-0372 | `zvariant_derive` | `zbus` (Linux portal stack) | 2027-05-19 |

**Why ignoring is sound (reviewed 2026-11-19, `onemark-5bw.3`):** every
crate arrives only as a transitive of Tauri's own dependency tree. None is
reachable from untrusted input in the shell — the commands take strings and
paths through the IPC boundary, and the `fs`/`dialog` plugins own the raw
I/O. The fix belongs to Tauri's dependency graph, not ours.

**Resolved by update, not ignored (2026-12-18, first real Actions run of
`security.yml`):** the run reported RUSTSEC-2026-0594 on `cookie` < 0.18.3
(private-cookie nonces can repeat in forked processes), transitive via
`tauri`. `cargo update -p cookie` in `src-tauri` moved it to 0.18.4, so no
ignore exists for it. An earlier draft of this note named `chrono` as the
crate; that was wrong. The same run reported `serde`, `serde_core` and
`serde_derive` 1.0.229, and `pin-project-lite` 0.2.17, as yanked. Both
`cargo audit` and `cargo deny` fail on a yanked crate. All three lockfiles
moved to serde 1.0.230 and `pin-project-lite` 0.2.19. No advisory ignore is
in force for a vulnerability; the table above lists only unmaintained crates.

**Resolved by update, not ignored (2026-12-31):** RUSTSEC-2026-0724 and
RUSTSEC-2026-0740 on `zbus`, and RUSTSEC-2026-0741 on `zvariant` (Linux
only), are fixed by `zbus` 5.19.2 and `zvariant` 5.15.2. `field-offset`
0.3.6 was yanked for a soundness fix. The lock has 0.3.8, by the same author.

**Licences of the repo's own crates (2026-12-18):** `onemark-engine` and
`onemark-wasm` declare PolyForm Noncommercial by file, because crates.io
rejects the `LicenseRef-` SPDX form (bead `onemark-7et.5`). `cargo-deny`
cannot recognise that licence text and reported both crates as unlicensed.
`deny.toml` now has one `[[licenses.clarify]]` entry for each crate. Each
entry names the crate and pins `LICENSE.md` by content hash. If `LICENSE.md`
changes, the gate fails until the hash is reviewed and updated.

## What happens on 2027-05-19

`cargo-deny` re-flags every expired ignore and the `cargo deny` job fails.
The failure is the reminder. On that date, whoever picks up the gate must:

1. **Check whether Tauri dropped the crates** — `cargo tree` in `src-tauri`
   for `proc-macro-error`, `unic-*`, `zbus_names`, `zvariant`,
   `zvariant_derive`. If a crate is gone from the lockfile, delete its
   ignore (both here and in `deny.toml`) and close `onemark-k0p`.
2. **If Tauri still carries them** — re-verify the reachability argument
   above against the current shell code, then write *new* dated ignores
   with a *new* expiry (6 months) and a note saying what changed. An ignore
   may be renewed only after the argument is re-checked, never by rote.
3. **If a crate grew a real vulnerability advisory** (not merely
   unmaintained) — that is not renewable. Upgrade Tauri, vendor a fix, or
   drop the dependency path.

## Mechanical notes

- `deny.toml` sits at the repo root and covers both roots; `security.yml`
  runs `cargo deny check` for the workspace and `src-tauri` through
  `--manifest-path` (which must sit *before* `check` on cargo-deny 0.21 —
  verified locally).
- Renews and removals happen in the same commit as the register update, so
  the register never drifts from the policy file.
- `security.yml` pins `cargo-audit` 0.23.0, `cargo-deny` 0.22.3 and
  `cargo-fuzz` 0.13.2, the latest releases on 2026-12-18. `deny.toml` and its
  licence-file hash are verified against `cargo-deny` 0.22.3. Update a pin
  and the policy file together.
- The licence-file hash in `deny.toml` is the value `cargo-deny` prints in
  its `gather-failure` warning when the clarify entry does not match.
