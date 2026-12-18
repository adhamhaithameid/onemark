# Environment notes — host tooling quirks

Verified fixes for machine-specific tooling failures. Change nothing global; use the
workarounds below. Last verified 2026-11-20 on darwin-arm64 (onemark-5ht).

## pnpm: global v12 cannot run the pinned 10.28.2

**Failure.** `package.json` pins `pnpm@10.28.2`. A global pnpm v12 (12.15.0) fails every
invocation with:

```
no @pnpm/exe.darwin-arm64 native binary was found for this host
```

v12 tries to fetch the pinned standalone binary and fails on this host.

**Workarounds (both verified).**

- Installs: run pnpm through corepack, which honours the pin:

  ```sh
  corepack pnpm install --frozen-lockfile
  ```

- Tests and one-off tools: call the per-package binaries directly, never through
  `pnpm exec` (it hangs on this machine):

  ```sh
  node_modules/.bin/vitest run
  node_modules/.bin/tsc --noEmit
  node_modules/.bin/tsx fidelity/src/diff.mjs
  ```

**CI impact: none.** CI uses `pnpm/action-setup@v4`, which installs the pinned 10.28.2
natively and never touches the broken v12 path.

**Do not.** Do not upgrade the pin to please v12 — the lockfile and every local checkout
agree on 10.28.2. Do not replace the global pnpm either; corepack is the supported path.
A future pin bump is a deliberate change (lockfile diff, CI check, this note updated).

## Rust: cargo PATH and the pinned toolchain

`rust-toolchain.toml` pins the toolchain on purpose. The cargo binary lives in
`~/.cargo/bin`, which is off the default PATH on this machine — run
`export PATH="$HOME/.cargo/bin:$PATH"` before cargo commands, or a MacPorts toolchain
shadows the pinned one.
