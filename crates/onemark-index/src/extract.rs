//! Reads one note: what the library shows about it and what it links to.
//!
//! The text comes from comrak's tree, so a `#tag` or `[[link]]` inside code
//! never counts.

use comrak::nodes::{AstNode, NodeValue};
use comrak::{parse_document, Arena, Options};

const SNIPPET_CHARS: usize = 160;

/// The facts of one note.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Extract {
    /// Front matter `title`, else the first heading, else empty.
    pub title: String,
    /// The first body text after the title.
    pub snippet: String,
    /// Lowercase, unique, in order of appearance, without `#`.
    pub tags: Vec<String>,
    /// Targets of `[[wikilinks]]` and of relative links, without anchors.
    pub links: Vec<String>,
    pub tasks_done: usize,
    pub tasks_total: usize,
    pub words: usize,
}

pub fn extract(source: &str) -> Extract {
    // Windows editors write a byte order mark; it would hide the first `#`.
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let mut options = Options::default();
    options.extension.table = true;
    options.extension.strikethrough = true;
    options.extension.tasklist = true;
    // Without it, `[!TIP]` is text and shows in the list.
    options.extension.alerts = true;
    options.extension.front_matter_delimiter = Some("---".to_string());

    let arena = Arena::new();
    let root = parse_document(&arena, source, &options);
    let mut out = Extract::default();
    let mut has_heading = false;
    let mut snippet = String::new();

    for node in root.descendants() {
        // The text is copied out first: a match on the borrow would hold it
        // while the children are read.
        let value = node.data.borrow().value.clone();
        match value {
            NodeValue::FrontMatter(raw) => read_front_matter(&raw, &mut out),
            NodeValue::TaskItem(item) => {
                out.tasks_total += 1;
                out.tasks_done += usize::from(item.symbol.is_some());
            }
            NodeValue::Link(link) => {
                if let Some(target) = relative_target(&link.url) {
                    push_unique(&mut out.links, target);
                }
            }
            NodeValue::Heading(_) | NodeValue::Paragraph | NodeValue::TableCell => {
                let is_heading = matches!(value, NodeValue::Heading(_));
                let (visible, scannable) = inline_text(node);
                out.words += visible.split_whitespace().count();
                scan_tags(&scannable, &mut out.tags);
                scan_wikilinks(&scannable, &mut out.links);
                let visible = visible.split_whitespace().collect::<Vec<_>>().join(" ");
                if is_heading && !has_heading {
                    has_heading = true;
                    if out.title.is_empty() {
                        out.title = visible;
                    }
                } else if snippet.chars().count() < SNIPPET_CHARS && !only_tags(&visible) {
                    if !snippet.is_empty() {
                        snippet.push(' ');
                    }
                    snippet.push_str(&without_link_marks(&visible));
                }
            }
            _ => {}
        }
    }
    out.snippet = truncate(&snippet, SNIPPET_CHARS);
    out
}

/// `(what a reader sees, the same text with code blanked out)`.
fn inline_text<'a>(block: &'a AstNode<'a>) -> (String, String) {
    fn walk<'a>(node: &'a AstNode<'a>, visible: &mut String, scannable: &mut String) {
        for child in node.children() {
            match &child.data.borrow().value {
                NodeValue::Text(text) => {
                    visible.push_str(text);
                    scannable.push_str(text);
                }
                NodeValue::Code(code) => {
                    visible.push_str(&code.literal);
                    scannable.push('\u{0}');
                }
                NodeValue::SoftBreak | NodeValue::LineBreak => {
                    visible.push(' ');
                    scannable.push('\n');
                }
                // Inline HTML has no children, so it adds nothing.
                _ => walk(child, visible, scannable),
            }
        }
    }
    let (mut visible, mut scannable) = (String::new(), String::new());
    walk(block, &mut visible, &mut scannable);
    (visible, scannable)
}

/// A line of tags says nothing about the note; the list shows tags already.
fn only_tags(text: &str) -> bool {
    text.split_whitespace().all(|word| word.starts_with('#'))
}

/// `[[Plan|the plan]]` reads as `the plan`.
fn without_link_marks(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some((before, inner, after)) = rest
        .split_once("[[")
        .and_then(|(before, tail)| tail.split_once("]]").map(|(i, a)| (before, i, a)))
    {
        out.push_str(before);
        out.push_str(inner.rsplit('|').next().unwrap_or(inner));
        rest = after;
    }
    out + rest
}

fn push_unique(list: &mut Vec<String>, value: String) {
    if !value.is_empty() && !list.contains(&value) {
        list.push(value);
    }
}

fn truncate(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.to_string(),
    }
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '-' | '_' | '/')
}

/// `#tag`, `#nested/tag` and Bear's `#several words#`. A `#` inside a word
/// does not start a tag, and `#123` is an issue number, not a tag.
fn scan_tags(text: &str, tags: &mut Vec<String>) {
    let mut previous: Option<char> = None;
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        let after = &rest[c.len_utf8()..];
        let at_boundary =
            previous.is_none_or(|p| p.is_whitespace() || matches!(p, '(' | '[' | ','));
        if c == '#' && at_boundary {
            let end = after.find(|c| !is_tag_char(c)).unwrap_or(after.len());
            let word = &after[..end];
            // The closed form wins only when it holds spaces: `#a b#`.
            let closed = after
                .find(['#', '\n'])
                .filter(|&i| after[i..].starts_with('#') && !word.is_empty())
                .map(|i| &after[..i])
                .filter(|t| t.contains(' ') && !t.ends_with(' '))
                .filter(|t| t.chars().all(|c| is_tag_char(c) || c == ' '));
            let tag = closed.unwrap_or(word);
            let clean = tag.trim_matches('/').to_lowercase();
            if clean.chars().any(char::is_alphabetic) {
                push_unique(tags, clean);
                previous = tag.chars().last();
                rest = &after[tag.len()..];
                if closed.is_some() {
                    previous = Some('#');
                    rest = &rest[1..];
                }
                continue;
            }
        }
        previous = Some(c);
        rest = after;
    }
}

/// `[[Note]]`, `[[Note|label]]`, `[[Note#Heading]]`.
fn scan_wikilinks(text: &str, links: &mut Vec<String>) {
    let mut rest = text;
    while let Some(open) = rest.find("[[") {
        rest = &rest[open + 2..];
        let Some(close) = rest.find("]]") else { return };
        let inner = &rest[..close];
        if !inner.contains(['\n', '[', ']']) {
            let target = inner.split(['|', '#']).next().unwrap_or("").trim();
            push_unique(links, target.to_string());
        }
        rest = &rest[close + 2..];
    }
}

/// The path of a link to another file of the library, or `None` for the web.
fn relative_target(url: &str) -> Option<String> {
    let path = url.split(['#', '?']).next().unwrap_or("");
    let is_web = path.contains(':') || path.starts_with("//");
    let is_note = path.to_ascii_lowercase().ends_with(".md");
    (!is_web && is_note).then(|| path.replace("%20", " "))
}

/// Obsidian's keys: `title: x` and `tags: [a, b]`, `tags: a, b` or a list.
fn read_front_matter(raw: &str, out: &mut Extract) {
    let mut in_tags = false;
    for line in raw.lines() {
        let trimmed = line.trim();
        if in_tags {
            if let Some(item) = trimmed.strip_prefix("- ") {
                push_unique(&mut out.tags, clean_tag(item));
                continue;
            }
            in_tags = false;
        }
        if let Some(title) = trimmed.strip_prefix("title:") {
            out.title = unquote(title).to_string();
        } else if let Some(value) = trimmed.strip_prefix("tags:") {
            let value = value.trim().trim_start_matches('[').trim_end_matches(']');
            in_tags = value.is_empty();
            for tag in value.split(',') {
                push_unique(&mut out.tags, clean_tag(tag));
            }
        }
    }
}

fn unquote(value: &str) -> &str {
    value.trim().trim_matches(['"', '\''])
}

fn clean_tag(value: &str) -> String {
    unquote(value).trim_start_matches('#').to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::extract;

    #[test]
    fn reads_the_title_and_the_snippet() {
        let note = extract("# Trip to *Aswan*\n\nPack the `lens`.\nLeave early.\n");
        assert_eq!(note.title, "Trip to Aswan");
        assert_eq!(note.snippet, "Pack the lens. Leave early.");
        assert_eq!(note.words, 8);
    }

    #[test]
    fn html_is_not_text() {
        let note = extract("a <b data-x='#no'>c</b> d\n");
        assert_eq!(note.snippet, "a c d");
        assert!(note.tags.is_empty());
    }

    #[test]
    fn a_long_tag_keeps_its_exact_words() {
        // A space before the closing sign, or another sign inside: not one tag.
        assert_eq!(extract("#a b #\n").tags, ["a"]);
        assert_eq!(extract("#a, b#\n").tags, ["a"]);
        assert_eq!(extract("#one two# #three\n").tags, ["one two", "three"]);
        assert!(
            extract("x # a b#\n").tags.is_empty(),
            "a space after the sign"
        );
        assert_eq!(
            extract("#one two\nthree#\n").tags,
            ["one"],
            "not over a line end"
        );
    }

    #[test]
    fn finds_every_wikilink_of_a_line() {
        assert_eq!(extract("[[A]][[B]] x [[]] [[C]]\n").links, ["A", "B", "C"]);
    }

    #[test]
    fn the_snippet_stops_at_its_limit() {
        let exact = "x".repeat(160);
        assert_eq!(extract(&format!("{exact}\n\nmore\n")).snippet, exact);
        let long = extract(&format!("{}\n\nmore\n", "y".repeat(158)));
        assert_eq!(long.snippet.chars().count(), 161, "160 and the ellipsis");
    }

    #[test]
    fn reads_windows_files() {
        let note = extract("\u{feff}# Win\r\n\r\nline #tag\r\n");
        assert_eq!(note.title, "Win");
        assert_eq!(note.tags, ["tag"]);
    }

    #[test]
    fn the_snippet_skips_tag_lines_and_link_marks() {
        let note = extract("# T\n\n#a #b\n\nSee [[Plan|the plan]] and [[Home]].\n");
        assert_eq!(note.snippet, "See the plan and Home.");
    }

    #[test]
    fn a_note_without_a_heading_has_no_title() {
        let note = extract("just text\n");
        assert_eq!(note.title, "");
        assert_eq!(note.snippet, "just text");
    }

    #[test]
    fn reads_every_tag_form() {
        let note = extract("#Work and #work/launch, (#idea) then #big plan# end\n\n- #list\n");
        assert_eq!(
            note.tags,
            ["work", "work/launch", "idea", "big plan", "list"]
        );
    }

    #[test]
    fn a_tag_needs_a_boundary_a_letter_and_prose() {
        let note = extract("a#b #123 `#code` C# x\n\n```\n#fence\n```\n\n    #indented\n");
        assert_eq!(note.tags, Vec::<String>::new());
    }

    #[test]
    fn two_separate_tags_are_not_one_long_tag() {
        assert_eq!(extract("#one two #three\n").tags, ["one", "three"]);
    }

    #[test]
    fn reads_wikilinks_and_relative_links_only() {
        let note = extract(
            "[[Plan]] [[Plan|again]] [[Notes/Day one#Top]] [a](sub/b%20c.md#x) \
             [web](https://x.dev/a.md) [img](a.png) `[[code]]`\n",
        );
        assert_eq!(note.links, ["Plan", "Notes/Day one", "sub/b c.md"]);
    }

    #[test]
    fn counts_tasks() {
        let note = extract("- [x] a\n- [ ] b\n  - [X] c\n");
        assert_eq!((note.tasks_done, note.tasks_total), (2, 3));
    }

    #[test]
    fn reads_front_matter() {
        let inline = extract("---\ntitle: \"My note\"\ntags: [Alpha, '#beta']\n---\n\n# Other\n");
        assert_eq!(inline.title, "My note");
        assert_eq!(inline.tags, ["alpha", "beta"]);
        let list = extract("---\ntags:\n  - one\n  - two\nx: y\n---\nbody\n");
        assert_eq!(list.tags, ["one", "two"]);
    }

    #[test]
    fn works_with_arabic_text() {
        let note = extract("# خطة\n\nنص قصير #عمل\n");
        assert_eq!(note.title, "خطة");
        assert_eq!(note.tags, ["عمل"]);
    }
}
