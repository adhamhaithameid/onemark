//! Changes links and tags in the text of a note, and nothing else.
//!
//! The edits are exact byte ranges outside code, HTML and URLs. After an edit
//! the note is read again: when its links or tags are not exactly the wanted
//! ones, there is no edit. A note that stays as it was can be repaired by its
//! author; a damaged one cannot.

use std::collections::BTreeSet;
use std::ops::Range;

use comrak::nodes::NodeValue;
use comrak::{parse_document, Arena};
use serde::{Deserialize, Serialize};

use crate::extract::{
    clean_tag, extract, note_options, relative_target, scan_tags, Extract, BYTE_ORDER_MARK,
};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkForm {
    /// `[[target]]`
    Wiki,
    /// `[text](target)`
    Url,
}

/// A new target for one link, in one form.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkChange {
    pub form: LinkForm,
    /// The target as the note writes it, without a heading.
    pub from: String,
    pub to: String,
}

impl LinkChange {
    pub fn wiki(from: &str, to: String) -> Self {
        Self {
            form: LinkForm::Wiki,
            from: from.to_string(),
            to,
        }
    }

    pub fn url(from: &str, to: String) -> Self {
        Self {
            form: LinkForm::Url,
            from: from.to_string(),
            to,
        }
    }
}

fn new_target<'a>(changes: &'a [LinkChange], form: LinkForm, from: &str) -> Option<&'a String> {
    let mut found = changes.iter().filter(|c| c.form == form && c.from == from);
    found.next().map(|change| &change.to)
}

type Edits = Vec<(Range<usize>, String)>;

/// Points links to new targets. `None` when nothing changes, or when the
/// change is not safe.
pub fn rewrite_links(source: &str, changes: &[LinkChange]) -> Option<String> {
    edit(
        source,
        |text, map| {
            let mut edits = wikilink_edits(text, map, changes);
            edits.extend(url_edits(text, map, changes));
            edits
        },
        |before, after| {
            let wanted = |form, targets: &[String]| {
                same_items(
                    targets
                        .iter()
                        .map(|target| new_target(changes, form, target).unwrap_or(target).clone()),
                )
            };
            before.tags == after.tags
                && wanted(LinkForm::Wiki, &before.links) == same_items(after.links.iter().cloned())
                && wanted(LinkForm::Url, &before.urls) == same_items(after.urls.iter().cloned())
        },
    )
}

fn same_items(items: impl Iterator<Item = String>) -> BTreeSet<String> {
    items.collect()
}

/// Renames `from` and the tags nested in it, or removes them without `to`.
pub fn rewrite_tag(source: &str, from: &str, to: Option<&str>) -> Option<String> {
    let renamed = |tag: &str| -> Option<Option<String>> {
        let rest = tag.strip_prefix(from)?;
        (rest.is_empty() || rest.starts_with('/')).then(|| to.map(|to| format!("{to}{rest}")))
    };
    edit(
        source,
        |text, map| {
            let mut edits = front_matter_edits(text, map, &renamed);
            for prose in map.prose(text.len()) {
                let start = prose.start;
                // Code before the text is not a boundary for a tag.
                let previous = map.blocks_before(start).then_some('\0');
                let previous = previous.or_else(|| text[..start].chars().next_back());
                scan_tags(&text[prose], previous, |range, tag| {
                    if let Some(new) = renamed(tag) {
                        let range = range.start + start..range.end + start;
                        edits.push(match new {
                            Some(new) => (range, written_tag(&new)),
                            None => (with_one_space(text, range), String::new()),
                        });
                    }
                });
            }
            edits
        },
        |before, after| {
            let wanted = before.tags.iter().filter_map(|tag| {
                let tag = renamed(tag).unwrap_or_else(|| Some(tag.clone()))?;
                Some(tag.to_lowercase())
            });
            same_items(wanted) == same_items(after.tags.iter().cloned())
                && before.links == after.links
                && before.urls == after.urls
        },
    )
}

fn edit(
    source: &str,
    find: impl FnOnce(&str, &Map) -> Edits,
    is_wanted: impl FnOnce(&Extract, &Extract) -> bool,
) -> Option<String> {
    let mark = if source.starts_with(BYTE_ORDER_MARK) {
        BYTE_ORDER_MARK
    } else {
        ""
    };
    let text = &source[mark.len()..];
    let mut edits = find(text, &Map::new(text));
    edits.retain(|(range, new)| text[range.clone()] != **new);
    if edits.is_empty() {
        return None;
    }
    edits.sort_by_key(|(range, _)| range.start);
    let mut out = mark.to_string();
    let mut end = 0;
    for (range, new) in edits {
        // Two finds of the same text would write it twice.
        if range.start < end {
            return None;
        }
        out.push_str(&text[end..range.start]);
        out.push_str(&new);
        end = range.end;
    }
    out.push_str(&text[end..]);
    is_wanted(&extract(source), &extract(&out)).then_some(out)
}

/// Where the parts of a note are, as byte ranges.
struct Map {
    /// Code, HTML and front matter: nothing in them is a link or a tag.
    closed: Vec<Range<usize>>,
    /// The `](url "title")` part of links and images, and whole definitions.
    urls: Vec<Range<usize>>,
    front_matter: Option<Range<usize>>,
}

impl Map {
    fn new(text: &str) -> Self {
        let mut lines = vec![0];
        lines.extend(text.match_indices('\n').map(|(i, _)| i + 1));
        let offset = |line: usize, column: usize| {
            let start = lines
                .get(line.saturating_sub(1))
                .copied()
                .unwrap_or(text.len());
            (start + column.saturating_sub(1)).min(text.len())
        };
        let mut map = Self {
            closed: Vec::new(),
            urls: Vec::new(),
            front_matter: None,
        };
        let arena = Arena::new();
        for node in parse_document(&arena, text, &note_options()).descendants() {
            let data = node.data.borrow();
            let place = data.sourcepos;
            let start = offset(place.start.line, place.start.column);
            let end = offset(place.end.line, place.end.column + 1).max(start);
            match data.value {
                NodeValue::Code(_)
                | NodeValue::CodeBlock(_)
                | NodeValue::HtmlBlock(_)
                | NodeValue::HtmlInline(_) => map.closed.push(start..end),
                NodeValue::FrontMatter(_) => {
                    map.closed.push(start..end);
                    map.front_matter = Some(start..end);
                }
                NodeValue::Link(_) | NodeValue::Image(_) => {
                    let last = node
                        .last_child()
                        .map(|child| child.data.borrow().sourcepos.end);
                    let text_end = last.map_or(start, |last| offset(last.line, last.column + 1));
                    map.urls.push(text_end.clamp(start, end)..end);
                }
                _ => {}
            }
        }
        for (i, start) in lines.iter().enumerate() {
            let end = lines.get(i + 1).map_or(text.len(), |next| next - 1);
            let line = &text[*start..end];
            let is_definition = line.trim_start().starts_with('[') && line.contains("]:");
            if is_definition && !map.closed.iter().any(|closed| closed.contains(start)) {
                map.urls.push(*start..end);
            }
        }
        map
    }

    /// The ranges between code and URLs.
    fn prose(&self, length: usize) -> Vec<Range<usize>> {
        let mut skip: Vec<_> = self.closed.iter().chain(&self.urls).cloned().collect();
        skip.sort_by_key(|range| range.start);
        let mut prose = Vec::new();
        let mut end = 0;
        for range in skip {
            if range.start > end {
                prose.push(end..range.start);
            }
            end = end.max(range.end);
        }
        prose.push(end..length);
        prose
    }

    fn blocks_before(&self, start: usize) -> bool {
        self.closed
            .iter()
            .chain(&self.urls)
            .any(|range| range.end == start && start > 0)
    }

    fn is_closed(&self, at: usize) -> bool {
        self.closed.iter().any(|range| range.contains(&at))
    }
}

fn wikilink_edits(text: &str, map: &Map, changes: &[LinkChange]) -> Edits {
    let mut edits = Vec::new();
    for (open, _) in text.match_indices("[[") {
        let inner = open + 2;
        let Some(length) = text[inner..].find("]]") else {
            break;
        };
        let link = &text[inner..inner + length];
        if map.is_closed(open) || link.contains(['\n', '[']) {
            continue;
        }
        // In a table, the sign before the label is written `\|`.
        let target = link
            .split(['|', '#'])
            .next()
            .unwrap_or("")
            .trim_end_matches('\\');
        let start = inner + target.len() - target.trim_start().len();
        let target = target.trim();
        if let Some(new) = new_target(changes, LinkForm::Wiki, target) {
            edits.push((start..start + target.len(), new.clone()));
        }
    }
    edits
}

fn url_edits(text: &str, map: &Map, changes: &[LinkChange]) -> Edits {
    let mut edits = Vec::new();
    for range in &map.urls {
        let part = &text[range.clone()];
        let Some(open) = part.find("](").or_else(|| part.find("]:")) else {
            continue;
        };
        let after = &part[open + 2..];
        let url = after.trim_start().trim_start_matches('<');
        let start = range.start + open + 2 + after.len() - url.len();
        let in_brackets = after.trim_start().starts_with('<');
        let end = url
            .find(|c: char| match in_brackets {
                true => c == '>',
                false => c.is_whitespace() || c == ')',
            })
            .unwrap_or(url.len());
        let path = url[..end].split(['#', '?']).next().unwrap_or("");
        let target = relative_target(path).unwrap_or_default();
        if let Some(new) = new_target(changes, LinkForm::Url, &target) {
            let new = if in_brackets {
                new.clone()
            } else {
                new.replace(' ', "%20")
            };
            edits.push((start..start + path.len(), new));
        }
    }
    edits
}

/// The items of `tags:` in the front matter.
fn front_matter_edits(
    text: &str,
    map: &Map,
    renamed: &impl Fn(&str) -> Option<Option<String>>,
) -> Edits {
    let Some(range) = map.front_matter.clone() else {
        return Vec::new();
    };
    let mut edits = Vec::new();
    let mut in_list = false;
    let mut start = range.start;
    for line in text[range].split_inclusive('\n') {
        let content = line.trim();
        let is_item = in_list && content.starts_with("- ");
        let is_key = content.starts_with("tags:");
        in_list = is_item || (is_key && content == "tags:");
        let skip = if is_item { 2 } else { "tags:".len() };
        if is_item || is_key {
            let values = start + (line.len() - line.trim_start().len()) + skip;
            let end = start + line.trim_end().len();
            let mut at = values.min(end);
            for item in text[at..end].split_inclusive(',') {
                let word = item.trim_matches([' ', ',', '[', ']', '"', '\'', '#']);
                let word_start = at + item.find(word).unwrap_or(0);
                match renamed(&clean_tag(word)) {
                    _ if word.is_empty() => {}
                    None => {}
                    Some(Some(new)) => edits.push((word_start..word_start + word.len(), new)),
                    Some(None) if is_item => edits.push((start..start + line.len(), String::new())),
                    Some(None) => {
                        let open = item.len() - item.trim_start_matches([' ', '[']).len();
                        let close = item.trim_end_matches([' ', ']']).len();
                        edits.push((at + open..at + close, String::new()));
                    }
                }
                at += item.len();
            }
        }
        start += line.len();
    }
    edits
}

/// `#tag`, or `#two words#`.
fn written_tag(tag: &str) -> String {
    let close = if tag.contains(' ') { "#" } else { "" };
    format!("#{tag}{close}")
}

/// Takes the space after a removed tag too, or the one before it.
fn with_one_space(text: &str, range: Range<usize>) -> Range<usize> {
    if text[range.end..].starts_with(' ') {
        range.start..range.end + 1
    } else if text[..range.start].ends_with(' ') {
        range.start - 1..range.end
    } else {
        range
    }
}

#[cfg(test)]
mod tests {
    use super::{rewrite_links, rewrite_tag, LinkChange};

    #[test]
    fn changes_every_form_of_a_link_and_keeps_the_rest() {
        let source = "[[Plan]] [[Plan|the plan]] [[ Plan#Goals ]] `[[Plan]]` [[Planet]]\r\n\r\n\
                      | a |\r\n|-|\r\n| [[Plan\\|x]] |\r\n\r\n```\r\n[[Plan]]\r\n```\r\n";
        let new = rewrite_links(source, &[LinkChange::wiki("Plan", "New plan".into())])
            .expect("a change");
        let wanted =
            "[[New plan]] [[New plan|the plan]] [[ New plan#Goals ]] `[[Plan]]` [[Planet]]\r\n\r\n\
                      | a |\r\n|-|\r\n| [[New plan\\|x]] |\r\n\r\n```\r\n[[Plan]]\r\n```\r\n";
        assert_eq!(new, wanted);
    }

    #[test]
    fn changes_the_url_of_a_link_and_keeps_its_title_and_heading() {
        let source = "\u{feff}[a.md](a.md#top \"a.md\") ![i](a.md) [b](<a.md>) [c][ref] `[x](a.md)`\n\n[ref]: a.md 'T'\n";
        let new =
            rewrite_links(source, &[LinkChange::url("a.md", "x y/b.md".into())]).expect("a change");
        assert_eq!(
            new,
            "\u{feff}[a.md](x%20y/b.md#top \"a.md\") ![i](x%20y/b.md) [b](<x y/b.md>) [c][ref] `[x](a.md)`\n\n[ref]: x%20y/b.md 'T'\n"
        );
    }

    #[test]
    fn a_note_without_the_link_does_not_change() {
        assert_eq!(
            rewrite_links(
                "[[Other]] and Plan\n",
                &[LinkChange::wiki("Plan", "New".into())]
            ),
            None
        );
        assert_eq!(
            rewrite_links("`[[Plan]]`\n", &[LinkChange::wiki("Plan", "New".into())]),
            None
        );
    }

    #[test]
    fn a_new_name_that_breaks_the_link_is_refused() {
        assert_eq!(
            rewrite_links("[[Plan]]\n", &[LinkChange::wiki("Plan", "a]] b".into())]),
            None
        );
        assert_eq!(
            rewrite_links("[a](a.md)\n", &[LinkChange::url("a.md", "b).md".into())]),
            None
        );
    }

    #[test]
    fn renames_a_tag_and_what_is_below_it() {
        let source = "#work, (#Work/launch) #workshop `#work` [x](a.md#work) https://x.dev/#work\n\n# work\n";
        assert_eq!(
            rewrite_tag(source, "work", Some("job")).expect("a change"),
            "#job, (#job/launch) #workshop `#work` [x](a.md#work) https://x.dev/#work\n\n# work\n"
        );
    }

    #[test]
    fn a_tag_can_get_or_lose_a_space() {
        assert_eq!(
            rewrite_tag("a #work b\n", "work", Some("my job")).unwrap(),
            "a #my job# b\n"
        );
        assert_eq!(
            rewrite_tag("a #my job# b\n", "my job", Some("work")).unwrap(),
            "a #work b\n"
        );
    }

    #[test]
    fn renames_a_tag_in_the_front_matter() {
        let inline = "---\ntitle: work\ntags: [work, \"#work/a\", other]\n---\n\ntext\n";
        assert_eq!(
            rewrite_tag(inline, "work", Some("job")).expect("a change"),
            "---\ntitle: work\ntags: [job, \"#job/a\", other]\n---\n\ntext\n"
        );
        let list = "---\ntags:\n  - work\n  - other\nx:\n  - work\n---\n\n#work\n";
        assert_eq!(
            rewrite_tag(list, "work", Some("job")).expect("a change"),
            "---\ntags:\n  - job\n  - other\nx:\n  - work\n---\n\n#job\n"
        );
    }

    #[test]
    fn removes_a_tag() {
        assert_eq!(
            rewrite_tag("a #work b #x\n", "work", None).unwrap(),
            "a b #x\n"
        );
        assert_eq!(rewrite_tag("a #work\n", "work", None).unwrap(), "a\n");
        assert_eq!(rewrite_tag("#work\n", "work", None).unwrap(), "\n");
        let list = "---\ntags:\n  - work\n  - other\n---\nx\n";
        assert_eq!(
            rewrite_tag(list, "work", None).unwrap(),
            "---\ntags:\n  - other\n---\nx\n"
        );
        let inline = "---\ntags: [work, other]\n---\nx\n";
        assert_eq!(
            rewrite_tag(inline, "work", None).unwrap(),
            "---\ntags: [ other]\n---\nx\n"
        );
    }

    #[test]
    fn a_new_tag_name_that_is_not_a_tag_is_refused() {
        for bad in ["123", "a#b", "a.b", ""] {
            assert_eq!(rewrite_tag("#work\n", "work", Some(bad)), None, "{bad:?}");
        }
    }

    #[test]
    fn works_with_arabic_text() {
        assert_eq!(
            rewrite_tag("نص #عمل نص\n", "عمل", Some("شغل")).unwrap(),
            "نص #شغل نص\n"
        );
    }
}
