//! Fuzz target (onemark-5bw.3): markdown straight to unsanitised HTML.
//!
//! Invariant: any byte string renders without panicking. Hostile content is
//! expected through this door — the output is unsanitised by contract
//! (`render_to_html` docs), so the security property lives downstream in the
//! sanitiser, not here. What must hold here: no crash, no hang, and the
//! output stays finite (comrak must not loop on nested constructs).
//!
//! Run: cargo fuzz run render_html -- -max_total_time=60

#![no_main]

use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    let source = String::from_utf8_lossy(data);
    let html = onemark_engine::render_to_html(&source, &onemark_engine::ParseOptions::gfm());
    assert!(html.len() <= source.len() * 16 + 4096, "render exploded in size");
});
