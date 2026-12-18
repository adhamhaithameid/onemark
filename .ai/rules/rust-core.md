# Rust core rules

Scope: `crates/*`, `src-tauri/src/*`, and the future `onemark-core-*`
crates of the native track ([docs/10](../docs/10-Native-Track-Plan.md)).

- The AST contract is frozen: what `onemark-engine` emits, the WASM build
  must emit byte-identically (NFR-6). Any change to the AST shape is an
  ADR plus a fixtures regeneration, never a drive-by edit.
- Toolchain: rust-toolchain.toml pins 1.97.1 on purpose; PATH needs
  `~/.cargo/bin` first (a MacPorts 1.84 shadows it otherwise).
- Gates: `cargo fmt --all --check`, `cargo clippy --workspace
  --all-targets -- -D warnings`, `cargo test --workspace`, and the same
  trio with `--manifest-path src-tauri/Cargo.toml`. All four must pass
  before a commit.
- Path validation lives at the seam (`verify_tree_path`, verifyInRoot):
  every write goes through it; symlinks are never followed; deletes go to
  the OS trash on desktop. Security fixes get a regression test in the
  same commit.
- New core crates (native track) live in the cargo workspace and join the
  same gates; the MCP server is a binary face of the same crates, never a
  second implementation.
