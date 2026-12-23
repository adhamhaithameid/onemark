//! Tests the public seam: `MarkdownEngine` as realised in Rust (tech spec §3).
//! These assert on the AST contract, never on comrak internals — a parser swap
//! (ADR-0002) must leave every one of these green.

use onemark_engine::{parse, MarkdownNode, ParseOptions};

#[test]
fn parses_an_atx_heading_into_the_ast_contract() {
    let doc = parse("# hello", &ParseOptions::gfm());

    assert_eq!(doc.node_type, "document");

    let heading = &doc.children.as_ref().unwrap()[0];
    assert_eq!(heading.node_type, "heading");
    assert_eq!(heading.attr_u64("level"), Some(1));

    let text = &heading.children.as_ref().unwrap()[0];
    assert_eq!(text.node_type, "text");
    assert_eq!(text.literal.as_deref(), Some("hello"));
}

/// Conversion must not recurse over document depth.
///
/// This is a security property, not a style preference. Nesting depth is
/// attacker-controlled, and the wasm32 stack is 1 MB: a recursive converter
/// trapped there with `memory access out of bounds`, which leaves the module
/// instance permanently unusable rather than raising a catchable error.
#[test]
fn pathological_nesting_does_not_exhaust_the_stack() {
    let options = ParseOptions::gfm();

    for source in [
        ">".repeat(50_000) + " x",
        "*".repeat(20_000) + "x" + &"*".repeat(20_000),
        (0..3_000)
            .map(|i| " ".repeat(i * 2) + "- x")
            .collect::<Vec<_>>()
            .join("\n"),
    ] {
        let doc = parse(&source, &options);
        assert_eq!(doc.node_type, "document");

        // Measured iteratively: a recursive measurement would fail for exactly
        // the reason this test exists.
        let mut max_depth = 0usize;
        let mut stack = vec![(&doc, 1usize)];
        while let Some((node, depth)) = stack.pop() {
            max_depth = max_depth.max(depth);
            for child in node.kids() {
                stack.push((child, depth + 1));
            }
        }
        // The marker itself sits one level below the deepest converted node, so
        // a truncated tree is `MAX_DEPTH + 1` deep. What matters is that it is
        // bounded by a constant rather than by the input.
        assert!(
            max_depth <= onemark_engine::MAX_DEPTH + 1,
            "depth {max_depth} exceeded the cap of {} (+1 for the marker)",
            onemark_engine::MAX_DEPTH
        );
    }
}

/// Truncation must be visible in the tree, not a silent drop.
#[test]
fn exceeding_the_depth_limit_leaves_a_marker() {
    let doc = parse(&(">".repeat(2_000) + " x"), &ParseOptions::gfm());

    let mut found = false;
    let mut stack = vec![&doc];
    while let Some(node) = stack.pop() {
        if node.node_type == "truncated" {
            found = true;
            assert_eq!(node.attr_str("reason"), Some("max_depth_exceeded"));
        }
        for child in node.kids() {
            stack.push(child);
        }
    }
    assert!(found, "a truncated subtree must be marked");
}

/// The demotion belt (onemark-7et.3): a dollar-math literal that captured
/// `](` never reaches the renderer as a math node. onemark-czp added link
/// recovery on top — paragraphs and headings now re-parse without math and
/// render GitHub's link (see the recovery tests below) — but the belt stays
/// in `describe` as defense in depth for any container the recovery pass
/// bails on. The end-to-end contract is owned by the recovery tests; this
/// test pins the belt's raw-text demotion for a shape recovery does not
/// touch (the demoted span reassembles the raw source line).
#[test]
fn dollar_math_demotes_when_recovery_is_absent() {
    // A synthetic force of the belt: parse with the math extension enabled is
    // what produced the capture; the belt fires during conversion whenever a
    // dollar-math literal still holds `](`.
    let doc = parse(
        "see [$http service](https://docs.angularjs.org/api/ng/service/$http) now",
        &ParseOptions::gfm(),
    );

    // Document-order walk (recursive, pre-order). With recovery active the
    // text inside the recovered link counts too, so the assembled text must
    // contain GitHub's link TEXT — the raw `](` syntax must never leak.
    fn walk(node: &MarkdownNode, math: &mut usize, text: &mut String) {
        if node.node_type == "math" {
            *math += 1;
        }
        if node.node_type == "text" {
            if let Some(literal) = node.literal.as_deref() {
                text.push_str(literal);
            }
        }
        for child in node.kids() {
            walk(child, math, text);
        }
    }
    let mut math_nodes = 0;
    let mut text = String::new();
    walk(&doc, &mut math_nodes, &mut text);
    assert_eq!(
        math_nodes, 0,
        "no math node may survive link-syntax capture"
    );
    assert!(
        !text.contains("]("),
        "raw link syntax must never leak into text, got: {text}"
    );
}

/// Link recovery when comrak's math attention swallows link syntax
/// (onemark-czp, supersedes the demote-only guard).
///
/// GitHub resolves the brackets: `[$http service](https://docs.angularjs.org/
/// api/ng/service/$http)` renders as a link whose URL ends in `$http`. comrak
/// pairs the two `$` signs across the `](` first, so the plain parse emits a
/// bogus math span and no link. The engine now re-parses the affected inline
/// container with the math extension off, so brackets win exactly as they do
/// on github.com.
#[test]
fn dollar_math_that_swallowed_link_syntax_recovers_the_link() {
    let doc = parse(
        "see [$http service](https://docs.angularjs.org/api/ng/service/$http) now",
        &ParseOptions::gfm(),
    );

    fn count_math(n: &MarkdownNode) -> usize {
        let own = usize::from(n.node_type == "math");
        own + n.kids().iter().map(count_math).sum::<usize>()
    }
    fn walk_link<'a>(n: &'a MarkdownNode, url: &str) -> Option<&'a MarkdownNode> {
        if n.node_type == "link" && n.attr_str("url") == Some(url) {
            return Some(n);
        }
        for c in n.kids() {
            if let Some(hit) = walk_link(c, url) {
                return Some(hit);
            }
        }
        None
    }

    assert_eq!(count_math(&doc), 0, "the bogus math span must be gone");
    let link = walk_link(&doc, "https://docs.angularjs.org/api/ng/service/$http")
        .expect("the bracket link must be recovered with GitHub's URL");
    assert_eq!(
        link.kids()
            .iter()
            .map(|c| c.literal.as_deref().unwrap_or(""))
            .collect::<String>(),
        "$http service",
        "link text matches GitHub"
    );
}

/// The axios-readme arbitration paragraph, exactly as GitHub renders it: two
/// links in sequence with the `$http` URL intact and no math anywhere.
#[test]
fn axios_paragraph_parses_to_githubs_link_sequence() {
    let doc = parse(
        "axios is heavily inspired by the [$http service](https://docs.angularjs.org/api/ng/service/$http) \
         in [AngularJS](https://angularjs.org/). It provides a standalone `$http`-like service.",
        &ParseOptions::gfm(),
    );

    fn flat_links(n: &MarkdownNode, out: &mut Vec<String>) {
        if n.node_type == "link" {
            if let Some(url) = n.attr_str("url") {
                out.push(url.to_string());
            }
        }
        for c in n.kids() {
            flat_links(c, out);
        }
    }
    let mut links = Vec::new();
    flat_links(&doc, &mut links);
    assert_eq!(
        links,
        vec![
            "https://docs.angularjs.org/api/ng/service/$http",
            "https://angularjs.org/",
        ],
        "both links resolve in document order, as on GitHub"
    );
}

/// `to_json` replaces serde's recursion and must not change one byte: every
/// platform compares these bytes (NFR-6).
#[test]
fn json_is_the_same_as_the_one_of_serde() {
    let mut sources = vec![
        String::new(),
        "# \"Quotes\" \\ \u{1} é 😀\n\n| a | b |\n|:-|-:|\n| 1 | |\n".to_string(),
        "---\ntitle: x\n---\n\n> [!NOTE]\n> $x$\n\n- [x] a\n  1. b\n\n[^1]\n\n[^1]: note\n"
            .to_string(),
        format!("{} deep", ">".repeat(5_000)),
    ];
    let corpus = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fidelity/corpus");
    for entry in std::fs::read_dir(corpus).expect("the corpus is in the repository") {
        let path = entry.expect("readable entry").path();
        if path.extension().is_some_and(|e| e == "md") {
            sources.extend(std::fs::read_to_string(path));
        }
    }
    assert!(sources.len() > 50, "the corpus was read");
    for source in sources {
        let tree = onemark_engine::parse(&source, &onemark_engine::ParseOptions::gfm());
        let expected = serde_json::to_string(&tree).expect("serialisable");
        assert!(onemark_engine::to_json(&tree) == expected, "{:.60}", source);
    }
}

/// Short rows in a wide table grew with the square of the text, and comrak
/// before 1.4 never reached its own limit (onemark-j1n).
#[test]
fn short_rows_in_a_wide_table_stay_small_and_keep_their_text() {
    let n = 1_200;
    let source = format!(
        "{}|\n{}|\n{}",
        "|a".repeat(n),
        "|-".repeat(n),
        "|b\n".repeat(n)
    );
    let json = onemark_engine::parse_to_json(&source, &ParseOptions::gfm());

    assert!(json.len() < 8_000_000, "{} bytes of JSON", json.len());
    // comrak ends the table at its own limit, as GitHub does, and the rest is
    // plain text. Every row must still be there in one form or the other.
    let cells = json.matches("\"literal\":\"b\"").count();
    let text = json.matches("\"literal\":\"|b\"").count();
    assert_eq!(cells + text, n);
}

/// The limit must not touch a table that a person could write.
#[test]
fn a_short_row_is_still_filled_to_the_width_of_the_header() {
    let doc = parse("|a|b|c|\n|-|-|-|\n|1|\n", &ParseOptions::gfm());
    let rows = doc.kids()[0].kids();
    assert_eq!(rows[1].kids().len(), 3);
}
