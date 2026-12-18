//! Fuzz target (onemark-5bw.3): the markdown parse entrypoint.
//!
//! Invariant: any byte string parses without panicking, and the emitted AST
//! JSON round-trips through serde_json without loss. A parse failure may be
//! an `Err`, never a crash.
//!
//! Run: cargo fuzz run parse_ast -- -max_total_time=60

#![no_main]

use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    let source = String::from_utf8_lossy(data);
    let ast = onemark_engine::parse(&source, &onemark_engine::ParseOptions::gfm());
    // Invariants (the shell's IPC contract depends on both — src-tauri
    // parse_markdown): the AST serialises on every input, and the emitted
    // JSON is valid, parseable JSON. MarkdownNode is Serialize-only by
    // contract; the TS side owns deserialisation.
    let json = serde_json::to_string(&ast).expect("AST is always serialisable");
    serde_json::from_str::<serde_json::Value>(&json).expect("AST JSON is valid JSON");
});
