# AI rules index

Domain rules for agents working in this repository, adapted from the
sis-backend `.ai/rules/` pattern. Read the rule file for the area you are
touching before writing code.

| File | Read when |
|---|---|
| [rust-core.md](rust-core.md) | You touch `crates/*`, the future `onemark-core-*` crates, or any Rust in `src-tauri` |
| [ts-shell.md](ts-shell.md) | You touch `apps/web/src/**` or the workspace packages' TypeScript |
| [testing.md](testing.md) | You write or change any test, gate or CI script |

Order of authority: the owner in the current chat, then ADRs and
`GLOSSARY.md`, then these files, then global agent instructions. The
glossary terms are not negotiable: Viewer/Notes are modes; Read/Source/
Split/Live are views; a workspace is one folder in the library.
