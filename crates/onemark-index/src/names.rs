//! Finds the note that a link means.
//!
//! The lookup is built once and used for every link. A scan over all names per
//! link took minutes for the links of 10,000 notes.

use std::collections::{BTreeSet, HashMap};

#[derive(Default)]
pub struct Names {
    paths: BTreeSet<String>,
    by_file: HashMap<String, String>,
    by_title: HashMap<String, String>,
}

impl Names {
    /// `notes` are `(path, title)` in path order: the first note wins a name.
    pub fn new<'a>(notes: impl Iterator<Item = (String, &'a str)>) -> Self {
        let mut names = Self::default();
        for (path, title) in notes {
            let file = file_name(&path).to_lowercase();
            names.by_file.entry(file).or_insert_with(|| path.clone());
            if !title.is_empty() {
                let title = title.to_lowercase();
                names.by_title.entry(title).or_insert_with(|| path.clone());
            }
            names.paths.insert(path);
        }
        names
    }

    /// The file that a link names, or else the note with this title.
    pub fn resolve(&self, target: &str, from: &str) -> Option<&str> {
        self.resolve_file(target, from).or_else(|| {
            let title = self.by_title.get(&target.to_lowercase());
            title.map(String::as_str)
        })
    }

    /// A path relative to `from`, a path from the root, then a file name.
    /// Obsidian finds a note in these ways only.
    pub fn resolve_file(&self, target: &str, from: &str) -> Option<&str> {
        let file = with_extension(target.trim_start_matches('/'));
        for folder in [folder_of(from), ""] {
            if let Some(path) = join(folder, &file).and_then(|path| self.paths.get(&path)) {
                return Some(path);
            }
        }
        if target.contains('/') {
            return None;
        }
        self.by_file.get(&file.to_lowercase()).map(String::as_str)
    }
}

pub fn folder_of(path: &str) -> &str {
    path.rfind('/').map_or("", |i| &path[..i])
}

pub fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn with_extension(path: &str) -> String {
    let lower = path.to_lowercase();
    if lower.ends_with(".md") || lower.ends_with(".markdown") {
        path.to_string()
    } else {
        format!("{path}.md")
    }
}

/// Joins and resolves `.` and `..`; `None` when the path leaves the library.
pub fn join(folder: &str, relative: &str) -> Option<String> {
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

/// The link from a note in `folder` to `path`: `../docs/Plan.md`.
pub fn relative(folder: &str, path: &str) -> String {
    let parts = |text| str::split(text, '/').filter(|s: &&str| !s.is_empty());
    let shared = parts(folder)
        .zip(parts(folder_of(path)))
        .take_while(|(a, b)| a == b)
        .count();
    let up = parts(folder).skip(shared).map(|_| "..");
    up.chain(parts(path).skip(shared))
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::relative;

    #[test]
    fn writes_the_shortest_relative_path() {
        assert_eq!(relative("", "a.md"), "a.md");
        assert_eq!(relative("x", "x/a.md"), "a.md");
        assert_eq!(relative("x/y", "x/a.md"), "../a.md");
        assert_eq!(relative("x/y", "z/a.md"), "../../z/a.md");
        assert_eq!(relative("x", "x/x/a.md"), "x/a.md");
        assert_eq!(relative("a/x/b", "a/y/b/c.md"), "../../y/b/c.md");
    }
}
