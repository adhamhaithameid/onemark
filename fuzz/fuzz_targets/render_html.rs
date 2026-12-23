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

/// Each `>` can open one quote, and one quote costs exactly this many bytes.
/// Growth stays linear, so the limit allows for it.
const QUOTE: usize = "<blockquote>\n</blockquote>\n".len();

/// The longest empty cell. A table adds at most `MAX_FILLED_CELLS` of them to
/// fill short rows (onemark-j1n).
const CELL: usize = "<td align=\"center\"></td>\n".len();

fuzz_target!(|data: &[u8]| {
    let source = String::from_utf8_lossy(data);
    let html = onemark_engine::render_to_html(&source, &onemark_engine::ParseOptions::gfm());
    let quotes = source.bytes().filter(|b| *b == b'>').count();
    // A row with a cell to fill needs two columns, and so a pipe.
    let filled = if source.contains('|') { onemark_engine::MAX_FILLED_CELLS } else { 0 };
    let limit = source.len() * 16 + quotes * QUOTE + filled * CELL + 4096;
    assert!(html.len() <= limit, "render exploded in size: {} > {limit}", html.len());
});
