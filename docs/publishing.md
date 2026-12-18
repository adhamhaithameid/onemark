# Publishing the engine packages

| Field | Value |
|---|---|
| Status | Draft — the packages are publish-*ready*, not published (bead `onemark-7et.5`) |
| Date | 2026-11-20 |
| Covers | `crates/onemark-engine`, `crates/onemark-wasm` (crates.io) · `@onemark/engine`, `@onemark/renderer` (npm) |

## What is prepared

**Crate metadata.** Both crates carry `description`, `version`, `edition`,
`repository` and `readme` from the workspace manifest. The licence is
`license-file = "LICENSE.md"`: crates.io rejects the repo's SPDX-like
`LicenseRef-PolyForm-Noncommercial-1.0.0` expression, so the published
crates point at the license file. Verified by `cargo package`: `LICENSE.md`
ships inside the `.crate` artifact.

**npm metadata.** `@onemark/engine` and `@onemark/renderer` dropped
`"private": true` and gained `description`, `files` allowlists (source +
wasm artifacts + licence, never test fixtures), `repository` with the
monorepo `directory`, and `publishConfig.access: "public"` (scoped packages
default to restricted, which would need a paid plan).

**Dry-run script.** `scripts/publish-dry-run.sh` runs the whole pre-flight
with no network writes and no tokens: `cargo package --list` for both
crates, a real `cargo package --no-verify` with a `LICENSE.md`-in-tarball
assertion, the wasm build, and `npm pack --dry-run` for both packages.

## The pre-publish checklist (do these before the first real release)

1. **Licence review (blocking).** PolyForm Noncommercial 1.0.0 covers the
   crates and packages; it forbids commercial use by others. Confirm the
   author accepts that the engine is source-available-noncommercial before
   publishing — or re-licence. `deny.toml`'s `[licenses]` section lists what
   the *dependencies* may use; it says nothing about our own choice.
2. **API stability pass.** The AST contract (`MarkdownNode`,
   `ParseOptions`, `GFM_OPTIONS`) is the published surface
   (ADR-0002/0003). Anything `#[doc(hidden)]` (for example
   `to_comrak_options`, exposed for the render spike) must not be part of a
   stable release; hide it or version it deliberately. Semver starts at
   0.1.0; breaking changes bump 0.x.
3. **WASM size.** `@onemark/engine` ships both wasm builds (~456 KB each
   raw). Record the number in the release notes; the app's own bundle gate
   (`scripts/check-bundle.mjs`) is unaffected.
4. **Fidelity gates green.** `scripts/publish-dry-run.sh` does not run the
   test suites — run `cargo test --workspace`, `pnpm -r test` (or the
   per-package binaries on machines where pnpm cannot run), and the
   `viewer-mode` CI job before tagging.

## Release steps (when the checklist is done)

```sh
# crates.io (needs an account + cargo login token; ~239 KB crate)
cargo publish -p onemark-engine
cargo publish -p onemark-wasm   # depends on the engine crate, publish after

# npm (needs an npm token with the @onemark scope; public access is set in
# publishConfig, so no --access flag is needed)
npm publish -w packages/engine
npm publish -w packages/renderer
```

Nothing here publishes on its own. `publish-dry-run.sh` is the only script
this bead ships, and it writes nothing outside `target/package` (which it
cleans up).

## Related

- ADR-0010 (PolyForm Noncommercial licence decision)
- ADR-0002/0003 (the engine wraps comrak; comrak stays hidden)
- bead `onemark-7et.5` (this work), `onemark-k0p` (dependency ignore register)
