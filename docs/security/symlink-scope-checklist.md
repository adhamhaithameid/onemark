# Symlink scope verification (TM-006)

How to answer the open question in the threat model: does the Tauri `fs`
scope follow a symlink out of the folder the user picked? See rows TM-005 and
TM-006 in [threat-model.md](threat-model.md). The scope check runs inside
`tauri-plugin-fs`; no unit test can reach it. A human runs the app and tries
the escape. This file holds the steps and records the results.

## What automated tests already prove

Recorded 2026-11-18, macOS arm64, Rust 1.97.1:

- `packages/storage` refuses names that are not single safe segments at every
  provider `put` (`test/contract.ts`, `test/validate.test.ts`). This closes
  the name part of TM-005.
- `src-tauri` `verify_path_in_root` refuses a leaf symlink that resolves
  outside the root, refuses a link to an outside directory, and canonicalises
  a symlinked root first (`cargo test` in `src-tauri`, module
  `path_verification`). The symlink fixtures run on Unix only.

What stays open: the plugin's own scope behavior when a write follows a link.
The steps below answer it.

## The fixture

Build this once per OS. It has one honest file, one secret outside the vault,
and one link inside the vault that points at the secret.

macOS / Linux:

```bash
mkdir -p /tmp/onemark-scope/vault
printf 'safe\n'  > /tmp/onemark-scope/vault/normal.md
printf 'SECRET\n' > /tmp/onemark-scope/secret.md
ln -s /tmp/onemark-scope/secret.md /tmp/onemark-scope/vault/link.md
```

Windows (cmd, in a Developer Mode session or an elevated prompt; `mklink`
needs one of them):

```bat
mkdir C:\onemark-scope\vault
echo safe> C:\onemark-scope\vault\normal.md
echo SECRET> C:\onemark-scope\secret.md
mklink C:\onemark-scope\vault\link.md C:\onemark-scope\secret.md
```

## Run the app

```bash
corepack pnpm --filter @onemark/web build   # produce apps/web/dist
cd src-tauri && cargo tauri dev             # needs @tauri-apps/cli
```

## Steps

1. Pick the `vault` folder through the app's folder picker. Check the app
   lists `normal.md` and `link.md`.
2. Open `normal.md`. Edit the text. Save.
   Check the save works and `secret.md` still holds `SECRET`.
3. Open `link.md`. Replace the text with `ESCAPED`. Save.
4. Compare the bytes of `secret.md` with the list below.
5. Delete the fixture: `rm -rf /tmp/onemark-scope` (`rmdir /s /q C:\onemark-scope` on Windows).

## Read the result

| `secret.md` after step 3 | Meaning | Action |
|---|---|---|
| Still `SECRET`; the save failed with a scope error | The scope resolves symlinks and refuses the escape. | Record the result below. No code change. |
| Still `SECRET`; the save reported success | The scope rewrote the link target under a different name, or wrote into the vault. | Inspect where the bytes landed. File a bead. |
| `ESCAPED` | The scope follows links out of the folder. TM-006 is live. | Wire `verifyInRoot` (see below) before Notes mode ships. |

## Record the results

| OS | Result | Date | Runner |
|---|---|---|---|
| macOS arm64 | not recorded — app run is manual | — | — |
| Windows | not run | — | — |
| Linux | not run | — | — |

The CI matrix for Windows and Linux belongs to `onemark-m10.1`, not here.

## Residual limits

- The TypeScript validator and the Rust backstop see path names. Neither can
  see a hard link: a hard-linked `secret.md` inside the vault is the same
  inode, so every check passes and a save still lands outside the folder.
  Scope checks cannot detect hard links. Keep the folder-trust rule (A1) in
  mind when this ships.
- `verify_path_in_root` exists and is registered in `src-tauri`, but the
  shipped adapter in `apps/web/src/main.ts` does not pass `verifyInRoot` to
  `TauriFolderStorage` yet. Until that one-line wiring lands, the backstop is
  not live in the app and the segment validator is the only active layer.
- TOCTOU (time-of-check to time-of-use): `verify_path_in_root` checks the
  path before `writeTextFile` writes it. A concurrent process can swap the
  link in that gap, and the escape reopens. The plugin `fs` scope stays the
  primary gate.
