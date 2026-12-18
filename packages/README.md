# Packages are deep modules

Every package under `packages/` is a **deep module**: a lot of behaviour
behind a small interface. The public surface is the package's **entry
points** — the top-level files of `packages/<name>/src/` (`index.ts` plus
any other root file). Everything in a subfolder (`src/lib/`, `src/assets/`,
…) is private. `apps/` are composition roots: free inside, but they may
reach packages only through their entry points.

**Import only through entry points.** `@onemark/engine` (the root file) and
`@onemark/engine/node` (a declared second entry) are fine;
`@onemark/engine/src/<folder>/...` is not. Prefer **several small entry
points** over one barrel file that re-exports a whole subtree.

Tests in a package's `test/` folder are private to the workspace, except
the shared contract suites (`test/contract.*`), which exist exactly for
consumers' tests.

## Enforcing

```bash
pnpm lint:boundaries     # dependency-cruiser; runs in CI
```

Config: [`../.dependency-cruiser.cjs`](../.dependency-cruiser.cjs) — four
error rules: entry-point boundary (from apps/root and across packages),
test-folder privacy, no circular dependencies. The rules are proven to
bite: a deep import from `apps/web` into `packages/renderer/src/assets/`
fails the check.

## Shape to copy

```
packages/<name>/
  package.json      # exports: one specifier per entry point
  src/index.ts      # entry point (public)
  src/<other>.ts    # another entry point, when a second surface is needed
  src/<folder>/     # implementation — private
  test/             # package tests (private; contract.* suites shared)
```

Vocabulary: deep module, interface, seam, adapter, depth — see the
codebase-design skill and `GLOSSARY.md` for the domain terms.
