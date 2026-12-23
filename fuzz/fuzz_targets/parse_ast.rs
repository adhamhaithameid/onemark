//! Fuzz target (onemark-5bw.3): the markdown parse entrypoint.
//!
//! Invariants, for any bytes: the parser does not panic, `parse_to_json` (what
//! the app calls) writes the same bytes as serde, and those bytes are JSON.
//!
//! Run: cargo fuzz run parse_ast -- -max_total_time=60

#![no_main]

use libfuzzer_sys::fuzz_target;
use serde::Deserialize;

fuzz_target!(|data: &[u8]| {
    let source = String::from_utf8_lossy(data);
    let options = onemark_engine::ParseOptions::gfm();
    let json = onemark_engine::parse_to_json(&source, &options);
    let tree = onemark_engine::parse(&source, &options);
    let expected = serde_json::to_string(&tree).expect("AST is always serialisable");
    assert!(json == expected, "parse_to_json and serde differ");
    // serde_json stops at 128 levels by default. The engine allows a tree of
    // MAX_DEPTH levels, and each one is two levels of JSON.
    let mut reader = serde_json::Deserializer::from_str(&json);
    reader.disable_recursion_limit();
    serde_json::Value::deserialize(&mut reader).expect("AST JSON is valid JSON");
    reader.end().expect("nothing after the JSON");
});
