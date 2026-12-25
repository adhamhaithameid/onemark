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
mod layout;
mod names;
mod protocol;
mod rewrite;
mod search;

use std::cell::OnceCell;
use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

pub use extract::{extract, Extract};
pub use protocol::handle;
pub use rewrite::{rewrite_links, rewrite_tag, LinkChange};

use names::{folder_of, join, relative, Names};
use search::{is_nested, Search, Subject};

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
    /// Words and operators; see `search.rs`.
    pub text: String,
    /// This tag or a tag nested in it.
    pub tag: Option<String>,
    /// A second tag that every note must have: the workspace.
    pub workspace: Option<String>,
    /// Notes in this folder or below it.
    pub folder: Option<String>,
    /// Notes in this folder do not show: the archive.
    pub hidden: Option<String>,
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

/// The links of one note that a move breaks.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Relink {
    /// Where the note is after the move.
    pub path: String,
    pub changes: Vec<LinkChange>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct GraphNode {
    /// `None` for a note that a link names but that does not exist.
    pub path: Option<String>,
    pub title: String,
    pub tags: Vec<String>,
}

/// All notes and the links between them, as positions in `nodes`.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Graph {
    pub nodes: Vec<GraphNode>,
    pub links: Vec<(usize, usize)>,
    /// Where to draw each node, after [`Graph::place`].
    pub places: Vec<(f32, f32)>,
}

impl Graph {
    pub fn place(mut self) -> Self {
        self.places = layout::layout(self.nodes.len(), &self.links);
        self
    }
}

#[derive(Default)]
pub struct NoteIndex {
    // Ordered, so every answer is the same on every platform.
    notes: BTreeMap<String, Note>,
    /// Built at the first link after a change.
    names: OnceCell<Names>,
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
        self.names.take();
    }

    /// Drops one note.
    pub fn remove(&mut self, path: &str) {
        self.notes.remove(path);
        self.names.take();
    }

    /// True when the index holds this note as it was at this time.
    pub fn is_current(&self, path: &str, modified_at: u64) -> bool {
        self.notes
            .get(path)
            .is_some_and(|note| note.modified_at == modified_at)
    }

    /// Drops the notes that are gone and returns the paths that need
    /// [`NoteIndex::upsert`]: new notes and notes with another time.
    pub fn sync(&mut self, listing: &[(String, u64)]) -> Vec<String> {
        let present: BTreeSet<&str> = listing.iter().map(|(path, _)| path.as_str()).collect();
        self.notes.retain(|path, _| present.contains(path.as_str()));
        self.names.take();
        listing
            .iter()
            .filter(|(path, time)| self.notes.get(path).is_none_or(|n| n.modified_at != *time))
            .map(|(path, _)| path.clone())
            .collect()
    }

    pub fn query(&self, query: &Query) -> Vec<NoteRow> {
        let search = Search::parse(&query.text);
        let mut hits: Vec<(bool, &String, &Note)> = self
            .notes
            .iter()
            .filter(|(path, note)| matches(query, path, note))
            .filter_map(|(path, note)| {
                let title = display_title(path, note).to_lowercase();
                let found = search.matches(&Subject {
                    title: &title,
                    path: &path.to_lowercase(),
                    text: &note.text,
                    facts: &note.facts,
                });
                found.then(|| (search.in_title(&title), path, note))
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

    /// The numbers of the notes with the tag `workspace` and outside `hidden`.
    pub fn overview(&self, workspace: Option<&str>, hidden: Option<&str>) -> Overview {
        let notes: Vec<&Note> = self
            .notes
            .iter()
            .filter(|(path, _)| hidden.is_none_or(|folder| !is_nested(path, folder)))
            .map(|(_, note)| note)
            .filter(|note| workspace.is_none_or(|tag| has_tag(note, tag)))
            .collect();
        let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
        for note in &notes {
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
            notes: notes.len(),
            untagged: notes.iter().filter(|n| n.facts.tags.is_empty()).count(),
            open_tasks: notes.iter().filter(|n| has_open_tasks(n)).count(),
            tags: counts
                .into_iter()
                .map(|(tag, count)| TagCount {
                    tag: tag.to_string(),
                    count,
                })
                .collect(),
        }
    }

    fn names(&self) -> &Names {
        self.names
            .get_or_init(|| self.names_after(|path| path.to_string()))
    }

    /// The names once every path is replaced by `moved(path)`.
    fn names_after(&self, moved: impl Fn(&str) -> String) -> Names {
        let mut notes: Vec<_> = self
            .notes
            .iter()
            .map(|(path, note)| (moved(path), note.facts.title.as_str()))
            .collect();
        notes.sort();
        Names::new(notes.into_iter())
    }

    /// The note that `target` means when `from` links to it.
    pub fn resolve(&self, target: &str, from: &str) -> Option<String> {
        self.names().resolve(target, from).map(str::to_string)
    }

    /// The links to change when a note or a folder moves. Ask before the move.
    pub fn relink(&self, from: &str, to: &str) -> Vec<Relink> {
        let moved = |path: &str| match path.strip_prefix(from) {
            Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("{to}{rest}"),
            _ => path.to_string(),
        };
        let before = self.names();
        let after = self.names_after(moved);
        let mut relinks = Vec::new();
        for (path, note) in &self.notes {
            let new_path = moved(path);
            let mut changes = Vec::new();
            let here = folder_of(&new_path);
            // What the target means after the move, when the move matters.
            let meaning = |target: &str| {
                let old = before.resolve(target, path)?;
                let new = moved(old);
                (new != old || new_path != *path).then_some(new)
            };
            for target in &note.facts.links {
                if let Some(new) = meaning(target) {
                    // A link by title keeps its text. A link by file name must
                    // name a file again, because Obsidian knows no titles.
                    let by_file = before.resolve_file(target, path).is_some();
                    let found = match by_file {
                        true => after.resolve_file(target, &new_path),
                        false => after.resolve(target, &new_path),
                    };
                    if found != Some(&new) {
                        let text = wiki_target(&after, &new, &new_path);
                        changes.push(LinkChange::wiki(target, text));
                    }
                }
            }
            for target in &note.facts.urls {
                if let Some(new) = meaning(target) {
                    // Other programs read a Markdown link as a path only.
                    if join(here, target).as_ref() != Some(&new) {
                        changes.push(LinkChange::url(target, relative(here, &new)));
                    }
                }
            }
            if !changes.is_empty() {
                relinks.push(Relink {
                    path: new_path,
                    changes,
                });
            }
        }
        relinks
    }

    /// Every note and every link, for the graph view.
    pub fn graph(&self) -> Graph {
        let mut graph = Graph::default();
        let mut position: BTreeMap<String, usize> = BTreeMap::new();
        for (path, note) in &self.notes {
            position.insert(path.clone(), graph.nodes.len());
            graph.nodes.push(GraphNode {
                path: Some(path.clone()),
                title: display_title(path, note).to_string(),
                tags: note.facts.tags.clone(),
            });
        }
        let mut missing: BTreeMap<String, usize> = BTreeMap::new();
        let mut links = BTreeSet::new();
        for (from, (path, note)) in self.notes.iter().enumerate() {
            for target in note.facts.targets() {
                let to = match self.names().resolve(target, path) {
                    Some(found) => position[found],
                    None => *missing.entry(target.to_lowercase()).or_insert_with(|| {
                        graph.nodes.push(GraphNode {
                            path: None,
                            title: target.clone(),
                            tags: Vec::new(),
                        });
                        graph.nodes.len() - 1
                    }),
                };
                if to != from {
                    links.insert((from, to));
                }
            }
        }
        graph.links = links.into_iter().collect();
        graph
    }

    /// The notes that link to `path`, newest first.
    pub fn backlinks(&self, path: &str) -> Vec<NoteRow> {
        let mut rows: Vec<NoteRow> = self
            .notes
            .iter()
            .filter(|(from, _)| from.as_str() != path)
            .filter(|(from, note)| {
                note.facts
                    .targets()
                    .any(|link| self.names().resolve(link, from) == Some(path))
            })
            .map(|(from, note)| row(from, note))
            .collect();
        rows.sort_by_key(|row| std::cmp::Reverse(row.modified_at));
        rows
    }

    /// The notes that name the title of `path` as words but do not link to it,
    /// newest first.
    pub fn mentions(&self, path: &str) -> Vec<NoteRow> {
        let Some(note) = self.notes.get(path) else {
            return Vec::new();
        };
        let title = display_title(path, note).to_lowercase();
        // A title of one or two signs is in almost every text.
        if title.chars().count() < 3 {
            return Vec::new();
        }
        let linked: BTreeSet<String> = self.backlinks(path).into_iter().map(|r| r.path).collect();
        let mut rows: Vec<NoteRow> = self
            .notes
            .iter()
            .filter(|(from, _)| from.as_str() != path && !linked.contains(*from))
            .filter(|(_, note)| has_words(&note.text, &title))
            .map(|(from, note)| row(from, note))
            .collect();
        rows.sort_by_key(|row| std::cmp::Reverse(row.modified_at));
        rows
    }
}

/// `words` stands in `text` and is not a part of longer words.
fn has_words(text: &str, words: &str) -> bool {
    text.match_indices(words).any(|(start, _)| {
        let before = text[..start].chars().next_back();
        let after = text[start + words.len()..].chars().next();
        ![before, after]
            .into_iter()
            .flatten()
            .any(char::is_alphanumeric)
    })
}

fn matches(query: &Query, path: &str, note: &Note) -> bool {
    let wanted = [&query.tag, &query.workspace];
    let folder = query.folder.as_ref();
    wanted.into_iter().flatten().all(|tag| has_tag(note, tag))
        && folder.is_none_or(|folder| is_nested(path, folder))
        && query
            .hidden
            .as_ref()
            .is_none_or(|folder| !is_nested(path, folder))
        && (!query.open_tasks || has_open_tasks(note))
        && (!query.untagged || note.facts.tags.is_empty())
        && query.since.is_none_or(|time| note.modified_at >= time)
}

/// The note has this tag or one below it.
fn has_tag(note: &Note, tag: &str) -> bool {
    note.facts.tags.iter().any(|own| is_nested(own, tag))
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

/// The shortest wikilink from `from` that means `path`.
fn wiki_target(names: &Names, path: &str, from: &str) -> String {
    let without_extension = path.strip_suffix(".md").unwrap_or(path);
    let name = names::file_name(without_extension);
    let is_clear = names.resolve_file(name, from) == Some(path);
    if is_clear { name } else { without_extension }.to_string()
}

#[cfg(test)]
mod tests {
    use super::{LinkChange, NoteIndex, Query};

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
    fn a_workspace_shows_only_its_notes_and_their_tags() {
        let mut index = library();
        index.upsert("both.md", "#work/launch #home\n", 5);
        index.upsert("workshop.md", "#workshop\n- [ ] saw\n", 6);
        let query = |tag: Option<&str>| Query {
            tag: tag.map(str::to_string),
            workspace: Some("work".into()),
            ..Query::default()
        };
        assert_eq!(
            paths(&index, query(None)),
            ["docs/Plan.md", "docs/Beta.md", "both.md"]
        );
        assert_eq!(paths(&index, query(Some("home"))), ["both.md"]);
        let overview = index.overview(Some("work"), None);
        let tags: Vec<_> = overview.tags.iter().map(|t| t.tag.as_str()).collect();
        assert_eq!(tags, ["home", "work", "work/launch"]);
        assert_eq!(
            (overview.notes, overview.untagged, overview.open_tasks),
            (3, 0, 1)
        );
    }

    #[test]
    fn a_hidden_folder_does_not_show_or_count() {
        let mut index = library();
        index.upsert("Archive/old.md", "#gone plan\n- [ ] x\n", 90);
        index.upsert("Archives.md", "plan\n", 80);
        let hidden = Some("Archive".to_string());
        let found = paths(
            &index,
            Query {
                text: "plan".into(),
                hidden,
                ..Query::default()
            },
        );
        assert_eq!(found, ["docs/Plan.md", "Archives.md", "Home.md"]);
        let overview = index.overview(None, Some("Archive"));
        assert_eq!((overview.notes, overview.open_tasks), (4, 1));
        assert!(overview.tags.iter().all(|tag| tag.tag != "gone"));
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
        let overview = index.overview(None, None);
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
    fn a_rename_changes_only_the_links_that_break() {
        let mut index = library();
        // A link by title still works after a rename of the file.
        index.upsert("t.md", "[[Launch plan]]\n", 1);
        let relinks = index.relink("docs/Plan.md", "docs/Roadmap.md");
        assert_eq!(relinks.len(), 1);
        assert_eq!(relinks[0].path, "Home.md");
        let change = LinkChange::wiki("Plan", "Roadmap".into());
        assert_eq!(relinks[0].changes, [change]);
    }

    #[test]
    fn a_link_by_file_name_does_not_become_a_link_by_title() {
        let mut index = NoteIndex::new();
        index.upsert("Plan.md", "# Plan\n", 1);
        index.upsert("t.md", "[[Plan]]\n", 1);
        let relinks = index.relink("Plan.md", "Map.md");
        assert_eq!(relinks[0].changes, [LinkChange::wiki("Plan", "Map".into())]);
    }

    #[test]
    fn a_folder_move_repairs_links_in_both_directions() {
        let relinks = library().relink("docs", "old/docs");
        // `[[Plan]]` in Home still finds the note by its name.
        let home = LinkChange::url("docs/Beta.md", "old/docs/Beta.md".into());
        // The moved note links back over one more folder.
        let beta = LinkChange::url("../Home.md", "../../Home.md".into());
        let got: Vec<_> = relinks
            .iter()
            .map(|r| (r.path.as_str(), r.changes.clone()))
            .collect();
        assert_eq!(
            got,
            [("Home.md", vec![home]), ("old/docs/Beta.md", vec![beta])]
        );
    }

    #[test]
    fn a_folder_with_a_similar_name_stays() {
        let mut index = NoteIndex::new();
        index.upsert("doc/a.md", "x\n", 1);
        index.upsert("docs/b.md", "x\n", 1);
        index.upsert("t.md", "[a](doc/a.md) [b](docs/b.md)\n", 1);
        let relinks = index.relink("doc", "new");
        assert_eq!(relinks.len(), 1);
        assert_eq!(
            relinks[0].changes,
            [LinkChange::url("doc/a.md", "new/a.md".into())]
        );
    }

    #[test]
    fn two_notes_with_one_name_get_the_full_path() {
        let mut index = library();
        index.upsert("a/Same.md", "x\n", 1);
        index.upsert("b/Other.md", "x\n", 1);
        index.upsert("t.md", "[[Other]]\n", 1);
        let relinks = index.relink("b/Other.md", "b/Same.md");
        assert_eq!(
            relinks[0].changes,
            [LinkChange::wiki("Other", "b/Same".into())]
        );
    }

    #[test]
    fn the_graph_has_every_note_and_every_missing_one_once() {
        let mut index = library();
        index.upsert(
            "z.md",
            "[[Nowhere]] [[nowhere]] [[z]] [[Plan]] [[Launch plan]]\n",
            1,
        );
        let graph = index.graph();
        let titles: Vec<_> = graph.nodes.iter().map(|n| n.title.as_str()).collect();
        assert_eq!(titles, ["Home", "Beta", "Launch plan", "z", "Nowhere"]);
        assert_eq!(graph.nodes[4].path, None);
        assert_eq!(graph.links, [(0, 1), (0, 2), (1, 0), (3, 2), (3, 4)]);
    }

    #[test]
    fn follows_the_links_of_ten_thousand_notes_quickly() {
        let mut index = NoteIndex::new();
        for i in 0..10_000 {
            let links: String = (1..6)
                .map(|k| format!("[[n{}]] ", (i * k) % 10_000))
                .collect();
            index.upsert(&format!("d{}/n{i}.md", i % 50), &links, i);
        }
        let start = std::time::Instant::now();
        assert_eq!(index.graph().nodes.len(), 10_000);
        assert!(!index.backlinks("d1/n1.md").is_empty());
        assert!(!index.relink("d1/n1.md", "d1/new.md").is_empty());
        let took = start.elapsed();
        println!("graph, backlinks and relink: {took:?}");
        assert!(took.as_secs() < 5, "{took:?}");
    }

    #[test]
    fn finds_mentions_without_a_link() {
        let mut index = library();
        index.upsert("a.md", "The launch plan, again.\n", 50);
        index.upsert("b.md", "(LAUNCH PLAN)\n", 60);
        index.upsert("c.md", "launch plans and relaunch plan\n", 70);
        index.upsert("d.md", "[[Plan]] is the launch plan\n", 80);
        let mentions = |path: &str| -> Vec<String> {
            index.mentions(path).into_iter().map(|r| r.path).collect()
        };
        assert_eq!(mentions("docs/Plan.md"), ["b.md", "a.md"]);
        assert!(mentions("gone.md").is_empty());

        // A short title says nothing; three signs are enough.
        index.upsert("ab.md", "x\n", 1);
        index.upsert("abc.md", "x\n", 1);
        index.upsert("t.md", "ab abc\n", 1);
        assert!(index.mentions("ab.md").is_empty());
        assert_eq!(index.mentions("abc.md")[0].path, "t.md");
    }

    #[test]
    fn one_note_can_be_dropped_and_asked_for_by_its_time() {
        let mut index = NoteIndex::new();
        index.upsert("a.md", "A", 1);
        index.upsert("b.md", "B", 2);
        assert!(index.is_current("a.md", 1));
        assert!(!index.is_current("a.md", 2));
        assert!(!index.is_current("c.md", 1));
        index.remove("a.md");
        assert!(!index.is_current("a.md", 1));
        assert_eq!(index.sync(&[("b.md".to_string(), 2)]), Vec::<String>::new());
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
        assert_eq!(index.overview(None, None).notes, 2, "Beta is gone");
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
