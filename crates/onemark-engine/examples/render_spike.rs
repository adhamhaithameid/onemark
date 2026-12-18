//! Spike (onemark-7et.1): render + sanitise entirely on the Rust side.
//!
//! Renders every corpus document with comrak's `format_html`, sanitises with
//! ammonia under a profile mirrored from `packages/renderer/src/sanitize.ts`,
//! and reports per-stage timings as JSON lines. With `--emit <dir>` it also
//! dumps the raw and sanitised HTML per document so the TypeScript driver
//! (`render_spike_driver.ts`, same directory) can diff tag sequences.
//!
//! This is evaluation code for ADR-0028, not a product path: the TS pipeline
//! stays the shipping renderer until the ADR says otherwise.
//!
//! Run: cargo run -p onemark-engine --example render_spike -- <corpus_dir> [--emit <dir>] [--rounds N]

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::time::Instant;

use comrak::{format_html, parse_document};
use onemark_engine::ParseOptions;

fn main() {
    let mut corpus_dir: Option<PathBuf> = None;
    let mut emit_dir: Option<PathBuf> = None;
    let mut rounds: usize = 3;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--emit" => emit_dir = Some(PathBuf::from(args.next().expect("--emit needs a dir"))),
            "--rounds" => {
                rounds = args
                    .next()
                    .expect("--rounds needs a number")
                    .parse()
                    .expect("rounds must be a number");
            }
            _ => corpus_dir = Some(PathBuf::from(arg)),
        }
    }
    let corpus_dir = corpus_dir.expect("corpus dir required");
    let mut files: Vec<PathBuf> = fs::read_dir(&corpus_dir)
        .expect("corpus dir readable")
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|ext| ext == "md"))
        .collect();
    files.sort();
    if files.is_empty() {
        eprintln!("no .md files in {}", corpus_dir.display());
        std::process::exit(2);
    }

    let options = ParseOptions::gfm();
    let comrak_options = onemark_engine::to_comrak_options(&options);
    let cleaner = spike_sanitiser();

    for path in &files {
        let source = fs::read_to_string(path).expect("corpus file readable");

        // Warm-up round, then `rounds` measured rounds; each stage keeps its
        // minimum (min-of-N is the standard noise filter for wall clocks).
        let mut parse_us = f64::MAX;
        let mut render_us = f64::MAX;
        let mut sanitise_us = f64::MAX;
        let mut html = String::new();
        let mut clean = String::new();
        for round in 0..=rounds {
            let arena = comrak::Arena::new();
            let t0 = Instant::now();
            let root = parse_document(&arena, &source, &comrak_options);
            let t1 = Instant::now();
            let mut out = String::new();
            format_html(root, &comrak_options, &mut out)
                .expect("formatting into a String cannot fail");
            let t2 = Instant::now();
            let cleaned = cleaner.clean(&out).to_string();
            let t3 = Instant::now();
            if round > 0 {
                parse_us = parse_us.min(us(t0, t1));
                render_us = render_us.min(us(t1, t2));
                sanitise_us = sanitise_us.min(us(t2, t3));
            }
            html = out;
            clean = cleaned;
            // `root` borrows `arena`; both drop together at the end of this
            // iteration's scope, after the strings have been cloned out.
        }

        let name = path.file_name().unwrap().to_string_lossy().to_string();
        if let Some(dir) = &emit_dir {
            fs::create_dir_all(dir).expect("emit dir creatable");
            let stem = path.file_stem().unwrap().to_string_lossy().to_string();
            fs::write(dir.join(format!("{stem}.rust-raw.html")), &html).expect("raw emit writable");
            fs::write(dir.join(format!("{stem}.rust.html")), &clean).expect("clean emit writable");
        }
        println!(
            "{}",
            serde_json::json!({
                "file": name,
                "bytes": source.len(),
                "html_bytes": html.len(),
                "sanitised_bytes": clean.len(),
                "parse_us": parse_us,
                "render_us": render_us,
                "sanitise_us": sanitise_us,
            })
        );
    }
}

fn us(start: Instant, end: Instant) -> f64 {
    end.duration_since(start).as_nanos() as f64 / 1000.0
}

/// The ammonia profile mirrored from `packages/renderer/src/sanitize.ts`
/// (ADR-0014 closed allowlist, PRD §5.3 media rule, TM-002 rel policy).
///
/// Deliberate deltas from the TS profile are listed in the spike report:
/// ammonia has no DOM, so hooks like the task-list checkbox constraint and
/// the class-token filter are expressed as attribute allowlists here.
fn spike_sanitiser() -> ammonia::Builder<'static> {
    let mut b = ammonia::Builder::default();
    b.tags(HashSet::from([
        // structure
        "p",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "blockquote",
        "hr",
        "br",
        "div",
        "section",
        "span",
        // lists
        "ul",
        "ol",
        "li",
        "dl",
        "dt",
        "dd",
        // code
        "pre",
        "code",
        "kbd",
        "samp",
        "var",
        // tables
        "table",
        "thead",
        "tbody",
        "tfoot",
        "tr",
        "th",
        "td",
        "caption",
        "colgroup",
        "col",
        // inline
        "a",
        "em",
        "strong",
        "del",
        "ins",
        "sub",
        "sup",
        "b",
        "i",
        "u",
        "s",
        "mark",
        "small",
        "abbr",
        "q",
        "cite",
        "time",
        // media: remote images are the sole permitted network use (PRD §5.3)
        "img",
        "figure",
        "figcaption",
        // disclosure
        "details",
        "summary",
        // task list checkboxes
        "input",
    ]));
    b.generic_attributes(HashSet::from([
        "alt",
        "title",
        "align",
        "class",
        "id",
        "lang",
        "dir",
        "colspan",
        "rowspan",
        "width",
        "height",
        "start",
        "reversed",
        "value",
        "open",
        "aria-label",
        "aria-hidden",
        "aria-describedby",
        "role",
    ]));
    b.tag_attributes(HashMap::from([
        ("a", HashSet::from(["href"])),
        ("img", HashSet::from(["src"])),
        ("input", HashSet::from(["type", "checked", "disabled"])),
    ]));
    b.url_schemes(HashSet::from(["http", "https", "mailto"]));
    b.url_relative(ammonia::UrlRelative::PassThrough);
    b.link_rel(Some("noopener noreferrer"));
    b.strip_comments(true);
    b
}
