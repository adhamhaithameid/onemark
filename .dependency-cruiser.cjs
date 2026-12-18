// @ts-check
// Deep-module enforcement for dependency-cruiser (setup-ts-deep-modules),
// adapted to OneMark's layout: packages live at packages/<name>/, apps at
// apps/<name>/.
//
// Each package under packages/ is a DEEP MODULE: a lot of behaviour behind a
// small interface. Its PUBLIC SURFACE is its ENTRY POINTS: the top-level
// files of packages/<name>/src/ (index.ts plus any other root file — several
// small entry points beat one giant barrel). Implementation in src/<folder>/
// is private. apps/ are composition roots: their internals are free to their
// own tests, but they may reach packages only through their entry points.
//
// The vocabulary: see docs and the codebase-design skill (module, interface,
// seam, adapter, depth).

const INTERNALS = "^packages/[^/]+/src/.+/";

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "entrypoint-boundary",
      comment:
        "Apps, root scripts, fidelity and bench import a package's entry points (its src/ top-level files) only — never src/ subfolders. Asset imports (css/wasm) are declarations, not module-graph edges.",
      severity: "error",
      from: { pathNot: "^packages/" },
      to: { path: INTERNALS, pathNot: "\\.(css|wasm)$" },
    },
    {
      name: "entrypoint-boundary-across-packages",
      comment:
        "A package's own files import each other freely, but reach OTHER packages only through their entry points.",
      severity: "error",
      from: { path: "^packages/([^/]+)/" },
      to: { path: INTERNALS, pathNot: "^packages/$1/src/.+/" },
    },
    {
      name: "package-tests-are-private",
      comment:
        "A package's test/ folder is reachable only from workspace insiders — except the shared contract suites (test/contract.*), which exist exactly for consumers' tests.",
      severity: "error",
      from: { pathNot: "^packages/" },
      to: { path: "^packages/[^/]+/test/", pathNot: "/test/contract\\." },
    },
    {
      name: "no-circular",
      comment: "No dependency cycles in the TypeScript layer.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // Build output and tooling artefacts are not part of the source graph.
    exclude: { path: "(^|/)(dist|coverage|graphify-out|node_modules)/" },
    // No root tsconfig on purpose: each package owns one. The webpack-based
    // resolver below handles the workspace's TS/JS without it.
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".json"],
    },
  },
};
