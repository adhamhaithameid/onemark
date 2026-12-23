//! The note library index.
//!
//! One implementation for every platform: the web app runs it as WASM inside
//! its worker, and the Tauri shell runs it as native code. Both sides speak
//! JSON, so the two builds answer with the same bytes.
//!
//! Search is a scan over lowercase text. 10,000 notes of 3 KB are 30 MB, and
//! a scan of that size takes a few milliseconds, so there is no second data
//! structure to keep correct.

mod extract;
mod protocol;

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

pub use extract::{extract, Extract};
pub use protocol::handle;

struct Note {
    facts: Extract,
    /// Lowercase source, for search.
    text: String,
    modified_at: u64,
}

/// One row of the note list.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteRow {
    pub path: String,
    pub title: String,
    pub snippet: String,
    pub tags: Vec<String>,
    pub modified_at: u64,
    pub tasks_done: usize,
    pub tasks_total: usize,
    pub words: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TagCount {
    pub tag: String,
    /// Notes with this tag or with a tag nested in it.
    pub count: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Query {
    /// Every word must occur in the title, the path or the text.
    pub text: String,
    /// This tag or a tag nested in it.
    pub tag: Option<String>,
    /// Notes in this folder or below it.
    pub folder: Option<String>,
    /// Notes that have open tasks.
    pub open_tasks: bool,
    pub untagged: bool,
    /// Notes changed at this time or later (epoch milliseconds).
    pub since: Option<u64>,
    /// Sort by title. The default is newest first.
    pub by_title: bool,
    /// 0 means no limit.
    pub limit: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub notes: usize,
    pub untagged: usize,
    pub open_tasks: usize,
    pub tags: Vec<TagCount>,
}

#[derive(Default)]
pub struct NoteIndex {
    // Ordered, so every answer is the same on every platform.
    notes: BTreeMap<String, Note>,
}

impl NoteIndex {
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds a note or replaces it.
    pub fn upsert(&mut self, path: &str, source: &str, modified_at: u64) {
        let note = Note {
            facts: extract(source),
            text: source.to_lowercase(),
            modified_at,
        };
        self.notes.insert(path.to_string(), note);
    }

    /// Drops the notes that are gone and returns the paths that need
    /// [`NoteIndex::upsert`]: new notes and notes with another time.
    pub fn sync(&mut self, listing: &[(String, u64)]) -> Vec<String> {
        let present: BTreeSet<&str> = listing.iter().map(|(path, _)| path.as_str()).collect();
        self.notes.retain(|path, _| present.contains(path.as_str()));
        listing
            .iter()
            .filter(|(path, time)| self.notes.get(path).is_none_or(|n| n.modified_at != *time))
            .map(|(path, _)| path.clone())
            .collect()
    }

    pub fn query(&self, query: &Query) -> Vec<NoteRow> {
        let text = query.text.to_lowercase();
        let words: Vec<&str> = text.split_whitespace().collect();
        let mut hits: Vec<(bool, &String, &Note)> = self
            .notes
            .iter()
            .filter(|(path, note)| matches(query, path, note))
            .filter_map(|(path, note)| {
                let title = display_title(path, note).to_lowercase();
                let path_text = path.to_lowercase();
                let found = words
                    .iter()
                    .all(|w| title.contains(w) || path_text.contains(w) || note.text.contains(w));
                let in_title = !words.is_empty() && words.iter().all(|w| title.contains(w));
                found.then_some((in_title, path, note))
            })
            .collect();
        hits.sort_by(|(title_a, path_a, a), (title_b, path_b, b)| {
            let order = if query.by_title {
                display_title(path_a, a)
                    .to_lowercase()
                    .cmp(&display_title(path_b, b).to_lowercase())
            } else {
                b.modified_at.cmp(&a.modified_at)
            };
            title_b.cmp(title_a).then(order).then(path_a.cmp(path_b))
        });
        let limit = if query.limit == 0 {
            usize::MAX
        } else {
            query.limit
        };
        hits.into_iter()
            .take(limit)
            .map(|(_, path, note)| row(path, note))
            .collect()
    }

    pub fn overview(&self) -> Overview {
        let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
        for note in self.notes.values() {
            // A note with `a/b` and `a/c` counts once for `a`.
            let mut own: BTreeSet<&str> = BTreeSet::new();
            for tag in &note.facts.tags {
                own.insert(tag);
                own.extend(tag.match_indices('/').map(|(i, _)| &tag[..i]));
            }
            for tag in own {
                *counts.entry(tag).or_default() += 1;
            }
        }
        Overview {
            notes: self.notes.len(),
            untagged: self
                .notes
                .values()
                .filter(|n| n.facts.tags.is_empty())
                .count(),
            open_tasks: self.notes.values().filter(|n| has_open_tasks(n)).count(),
            tags: counts
                .into_iter()
                .map(|(tag, count)| TagCount {
                    tag: tag.to_string(),
                    count,
                })
                .collect(),
        }
    }

    /// The note that `target` means when `from` links to it: an exact path,
    /// a path relative to `from`, then a file name or a title.
    pub fn resolve(&self, target: &str, from: &str) -> Option<String> {
        let with_ext = |p: &str| {
            if p.to_lowercase().ends_with(".md") {
                p.to_string()
            } else {
                format!("{p}.md")
            }
        };
        let file = with_ext(target.trim_start_matches('/'));
        let folder = from.rfind('/').map_or("", |i| &from[..i]);
        for candidate in [join(folder, &file), join("", &file)].into_iter().flatten() {
            if self.notes.contains_key(&candidate) {
                return Some(candidate);
            }
        }
        if target.contains('/') {
            return None;
        }
        let wanted = file.to_lowercase();
        let title = target.to_lowercase();
        let name_of = |path: &str| path.rsplit('/').next().unwrap_or(path).to_lowercase();
        self.notes
            .keys()
            .find(|path| name_of(path) == wanted)
            .or_else(|| {
                self.notes
                    .iter()
                    .find(|(_, note)| note.facts.title.to_lowercase() == title)
                    .map(|(path, _)| path)
            })
            .cloned()
    }

    /// The notes that link to `path`, newest first.
    pub fn backlinks(&self, path: &str) -> Vec<NoteRow> {
        let mut rows: Vec<NoteRow> = self
            .notes
            .iter()
            .filter(|(from, _)| from.as_str() != path)
            .filter(|(from, note)| {
                note.facts
                    .links
                    .iter()
                    .any(|link| self.resolve(link, from).as_deref() == Some(path))
            })
            .map(|(from, note)| row(from, note))
            .collect();
        rows.sort_by_key(|row| std::cmp::Reverse(row.modified_at));
        rows
    }
}

fn matches(query: &Query, path: &str, note: &Note) -> bool {
    let nested = |value: &str, parent: &str| {
        value == parent
            || value
                .strip_prefix(parent)
                .is_some_and(|r| r.starts_with('/'))
    };
    query
        .tag
        .as_ref()
        .is_none_or(|tag| note.facts.tags.iter().any(|t| nested(t, tag)))
        && query
            .folder
            .as_ref()
            .is_none_or(|folder| nested(path, folder))
        && (!query.open_tasks || has_open_tasks(note))
        && (!query.untagged || note.facts.tags.is_empty())
        && query.since.is_none_or(|time| note.modified_at >= time)
}

fn has_open_tasks(note: &Note) -> bool {
    note.facts.tasks_done < note.facts.tasks_total
}

/// The title, or the file name without its extension.
fn display_title<'a>(path: &'a str, note: &'a Note) -> &'a str {
    if !note.facts.title.is_empty() {
        return &note.facts.title;
    }
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.').map_or(name, |(stem, _)| stem)
}

fn row(path: &str, note: &Note) -> NoteRow {
    NoteRow {
        path: path.to_string(),
        title: display_title(path, note).to_string(),
        snippet: note.facts.snippet.clone(),
        tags: note.facts.tags.clone(),
        modified_at: note.modified_at,
        tasks_done: note.facts.tasks_done,
        tasks_total: note.facts.tasks_total,
        words: note.facts.words,
    }
}

/// Joins and resolves `.` and `..`; `None` when the path leaves the library.
fn join(folder: &str, relative: &str) -> Option<String> {
    let mut parts: Vec<&str> = folder.split('/').filter(|s| !s.is_empty()).collect();
    for segment in relative.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            name => parts.push(name),
        }
    }
    Some(parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::{NoteIndex, Query};

    fn library() -> NoteIndex {
        let mut index = NoteIndex::new();
        index.upsert(
            "Home.md",
            "# Home\n\nSee [[Plan]] and [b](docs/Beta.md).\n",
            10,
        );
        index.upsert(
            "docs/Plan.md",
            "# Launch plan\n\n#work/launch\n\n- [ ] ship\n",
            30,
        );
        index.upsert("docs/Beta.md", "Back to [home](../Home.md). #work\n", 20);
        index
    }

    fn paths(index: &NoteIndex, query: Query) -> Vec<String> {
        index.query(&query).into_iter().map(|r| r.path).collect()
    }

    #[test]
    fn lists_newest_first_or_by_title() {
        let index = library();
        assert_eq!(
            paths(&index, Query::default()),
            ["docs/Plan.md", "docs/Beta.md", "Home.md"]
        );
        let by_title = Query {
            by_title: true,
            ..Query::default()
        };
        assert_eq!(
            paths(&index, by_title),
            ["docs/Beta.md", "Home.md", "docs/Plan.md"]
        );
    }

    #[test]
    fn filters_by_tag_folder_tasks_and_time() {
        let index = library();
        let tag = Query {
            tag: Some("work".into()),
            ..Query::default()
        };
        assert_eq!(paths(&index, tag), ["docs/Plan.md", "docs/Beta.md"]);
        let folder = Query {
            folder: Some("doc".into()),
            ..Query::default()
        };
        assert!(
            paths(&index, folder).is_empty(),
            "a name prefix is not a folder"
        );
        let tasks = Query {
            open_tasks: true,
            ..Query::default()
        };
        assert_eq!(paths(&index, tasks), ["docs/Plan.md"]);
        let untagged = Query {
            untagged: true,
            ..Query::default()
        };
        assert_eq!(paths(&index, untagged), ["Home.md"]);
        let since = Query {
            since: Some(20),
            limit: 1,
            ..Query::default()
        };
        assert_eq!(paths(&index, since), ["docs/Plan.md"]);
    }

    #[test]
    fn search_needs_every_word_and_ranks_titles_first() {
        let mut index = library();
        index.upsert("new.md", "the launch PLAN lives elsewhere\n", 99);
        let find = |text: &str| Query {
            text: text.into(),
            ..Query::default()
        };
        assert_eq!(
            paths(&index, find("plan launch")),
            ["docs/Plan.md", "new.md"]
        );
        assert!(paths(&index, find("plan zebra")).is_empty());
    }

    #[test]
    fn counts_a_parent_tag_once_per_note() {
        let mut index = library();
        index.upsert("two.md", "#work/a #work/b\n", 1);
        let overview = index.overview();
        let count = |tag: &str| overview.tags.iter().find(|t| t.tag == tag).map(|t| t.count);
        assert_eq!(count("work"), Some(3));
        assert_eq!(count("work/launch"), Some(1));
        assert_eq!(
            (overview.notes, overview.untagged, overview.open_tasks),
            (4, 1, 1)
        );
    }

    #[test]
    fn resolves_links_the_way_obsidian_does() {
        let index = library();
        assert_eq!(
            index.resolve("Plan", "Home.md").as_deref(),
            Some("docs/Plan.md")
        );
        assert_eq!(
            index.resolve("launch plan", "Home.md").as_deref(),
            Some("docs/Plan.md")
        );
        assert_eq!(
            index.resolve("Beta", "docs/Plan.md").as_deref(),
            Some("docs/Beta.md")
        );
        assert_eq!(
            index.resolve("../Home.md", "docs/Beta.md").as_deref(),
            Some("Home.md")
        );
        assert_eq!(index.resolve("../../etc/passwd.md", "docs/Beta.md"), None);
        assert_eq!(index.resolve("Nothing", "Home.md"), None);
    }

    #[test]
    fn search_reads_the_title_the_path_and_the_text() {
        let mut index = NoteIndex::new();
        index.upsert("folder/file.md", "---\ntitle: Name\n---\nbody\n", 1);
        for word in ["name", "folder", "body", "name folder body"] {
            let query = Query {
                text: word.into(),
                ..Query::default()
            };
            assert_eq!(paths(&index, query), ["folder/file.md"], "{word}");
        }
    }

    #[test]
    fn resolves_from_the_root_and_past_empty_segments() {
        let mut index = library();
        index.upsert("top.md", "x", 1);
        assert_eq!(
            index.resolve("/top", "docs/Plan.md").as_deref(),
            Some("top.md")
        );
        assert_eq!(
            index.resolve("docs//Plan", "top.md").as_deref(),
            Some("docs/Plan.md")
        );
        assert_eq!(
            index.resolve("Beta", "docs//Plan.md").as_deref(),
            Some("docs/Beta.md")
        );
    }

    #[test]
    fn finds_backlinks() {
        let index = library();
        let links = |path: &str| -> Vec<String> {
            index.backlinks(path).into_iter().map(|r| r.path).collect()
        };
        assert_eq!(links("docs/Plan.md"), ["Home.md"]);
        assert_eq!(links("Home.md"), ["docs/Beta.md"]);
    }

    #[test]
    fn sync_drops_missing_notes_and_reports_changed_ones() {
        let mut index = library();
        let listing = [
            ("Home.md".to_string(), 10),
            ("docs/Plan.md".to_string(), 31),
            ("new.md".to_string(), 1),
        ];
        assert_eq!(index.sync(&listing), ["docs/Plan.md", "new.md"]);
        assert_eq!(index.overview().notes, 2, "Beta is gone");
    }

    #[test]
    fn searches_ten_thousand_notes_quickly() {
        let mut index = NoteIndex::new();
        let body = "word ".repeat(600);
        for i in 0..10_000 {
            index.upsert(&format!("n{i}.md"), &format!("# Note {i}\n\n{body}"), i);
        }
        let start = std::time::Instant::now();
        let hits = index.query(&Query {
            text: "note 9999".into(),
            ..Query::default()
        });
        assert_eq!(hits.len(), 1);
        println!("query over 30 MB: {:?}", start.elapsed());
    }
}
