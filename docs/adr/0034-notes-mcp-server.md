# ADR-0034: Notes MCP server

| Field | Value |
|---|---|
| Status | **Accepted** (direction) — ships after the core consolidation, on the same crates |
| Date | 2026-12-18 |
| Author instruction | "Add MCP and all the integration stuff" (2026-12-18); the author chose the notes-server scope from the recorded options |

## Decision

OneMark ships an **MCP server** (`onemark-mcp`, Rust, stdio transport) that
exposes the user's own notes to MCP clients:

- `search_notes` — full-text search over open workspaces (the QuickOpen/
  search index core);
- `read_document` — one document's text by workspace + path;
- `write_document` — create or update a document (through the same
  atomic-write + journal path the app uses);
- `list_workspaces` / `list_documents` — the library surfaces.

## Rules

- The server is **local and read-mostly**: writes go through the same
  verified-path, atomic-write core as the app; no network transport ships.
- The server and the app share one core crate set; the MCP server is a
  second binary face of the same library, never a second implementation.
- Integrations beyond notes (Drive/OneDrive sync as MCP resources) wait
  for [ADR-0018](0018-opt-in-sync-adapters.md) adapters and the
  `onemark-lq7` verifyInRoot wiring; they are out of scope here.
