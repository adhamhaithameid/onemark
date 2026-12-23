//! The search language: Obsidian's operators and Bear's short forms.
//!
//! `plan "exact words" -draft tag:work path:docs file:beta title:launch`,
//! `#work`, `task-todo:`, `task-done:`, `@untagged`, and `OR` between groups.

use crate::extract::Extract;

#[derive(Debug, Clone, PartialEq)]
enum Field {
    /// The title, the path or the text.
    Any,
    Title,
    Path,
    File,
    Text,
    /// This tag or a tag nested in it.
    Tag,
    /// A tag that starts with these letters: `#wor` finds `#work`.
    TagStart,
    TaskTodo,
    TaskDone,
    Untagged,
}

#[derive(Debug, Clone, PartialEq)]
struct Term {
    field: Field,
    value: String,
    negated: bool,
}

/// A parsed search: any group must match, and every term of that group.
#[derive(Debug, Default)]
pub struct Search {
    groups: Vec<Vec<Term>>,
}

/// What the search reads of a note. All text is lowercase.
pub struct Subject<'a> {
    pub title: &'a str,
    pub path: &'a str,
    pub text: &'a str,
    pub facts: &'a Extract,
}

const OPERATORS: [(&str, Field); 8] = [
    ("title:", Field::Title),
    ("path:", Field::Path),
    ("file:", Field::File),
    ("content:", Field::Text),
    ("tag:", Field::Tag),
    ("task-todo:", Field::TaskTodo),
    ("task-done:", Field::TaskDone),
    ("@untagged", Field::Untagged),
];

impl Search {
    pub fn parse(text: &str) -> Self {
        let mut groups = vec![Vec::new()];
        for word in split_words(text) {
            if word == "OR" {
                groups.push(Vec::new());
            } else if let Some(term) = read_term(&word) {
                groups.last_mut().expect("never empty").push(term);
            }
        }
        // `plan OR` is a search that is not finished, not a match for all.
        groups.retain(|group| !group.is_empty());
        Self { groups }
    }

    pub fn matches(&self, note: &Subject) -> bool {
        self.groups.is_empty()
            || self
                .groups
                .iter()
                .any(|group| group.iter().all(|term| term.matches(note)))
    }

    /// The title has every plain word of a group: these notes come first.
    pub fn in_title(&self, title: &str) -> bool {
        self.groups.iter().any(|group| {
            let mut words = group.iter().filter(|t| t.field == Field::Any && !t.negated);
            words.clone().next().is_some() && words.all(|t| title.contains(&t.value))
        })
    }
}

impl Term {
    fn matches(&self, note: &Subject) -> bool {
        let value = self.value.as_str();
        let tags = &note.facts.tags;
        let found = match self.field {
            Field::Any => [note.title, note.path, note.text]
                .iter()
                .any(|text| text.contains(value)),
            Field::Title => note.title.contains(value),
            Field::Path => note.path.contains(value),
            Field::File => crate::names::file_name(note.path).contains(value),
            Field::Text => note.text.contains(value),
            Field::Tag => tags.iter().any(|tag| is_nested(tag, value)),
            Field::TagStart => tags.iter().any(|tag| tag.starts_with(value)),
            Field::TaskTodo => note.facts.tasks_done < note.facts.tasks_total,
            Field::TaskDone => note.facts.tasks_done > 0,
            Field::Untagged => tags.is_empty(),
        };
        found != self.negated
    }
}

/// `value` is `parent` or is below it.
pub fn is_nested(value: &str, parent: &str) -> bool {
    value
        .strip_prefix(parent)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// Splits at spaces outside quotes; the quotes stay in the word.
fn split_words(text: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let mut quoted = false;
    for c in text.chars() {
        if c.is_whitespace() && !quoted {
            words.push(String::new());
            continue;
        }
        quoted ^= c == '"';
        words.last_mut().expect("never empty").push(c);
    }
    words.retain(|word| !word.is_empty());
    words
}

fn read_term(word: &str) -> Option<Term> {
    let (negated, body) = match word.strip_prefix('-') {
        Some(rest) if !rest.is_empty() => (true, rest),
        _ => (false, word),
    };
    let lower = body.to_lowercase();
    let (field, raw) = OPERATORS
        .iter()
        .find_map(|(name, field)| lower.strip_prefix(name).map(|raw| (field.clone(), raw)))
        .or_else(|| lower.strip_prefix('#').map(|raw| (Field::TagStart, raw)))
        .unwrap_or((Field::Any, &lower));
    let value = raw.replace('"', "");
    let value = match field {
        Field::Tag => value.trim_matches(['#', '/']).to_string(),
        // A lone `#` is text, and `tag:` alone waits for its value.
        Field::TagStart if value.is_empty() => {
            return Some(Term {
                field: Field::Any,
                value: "#".into(),
                negated,
            })
        }
        _ => value,
    };
    let needs_value = !matches!(field, Field::TaskTodo | Field::TaskDone | Field::Untagged);
    (!needs_value || !value.is_empty()).then_some(Term {
        field,
        value,
        negated,
    })
}

#[cfg(test)]
mod tests {
    use super::{Search, Subject};
    use crate::extract;

    fn finds(search: &str) -> bool {
        let source =
            "# Launch plan\n\nShip on Friday with Mona.\n\n#work/launch #big idea#\n\n- [ ] book\n";
        finds_in(source, search)
    }

    fn finds_in(source: &str, search: &str) -> bool {
        let facts = extract(source);
        Search::parse(search).matches(&Subject {
            title: "launch plan",
            path: "docs/q3/plan.md",
            text: &source.to_lowercase(),
            facts: &facts,
        })
    }

    #[test]
    fn every_operator_finds_and_refuses() {
        for (yes, no) in [
            ("friday mona", "friday zebra"),
            ("\"on friday\"", "\"friday on\""),
            ("\"on friday\" ship", "\"on friday\" zebra"),
            ("-zebra", "-friday"),
            ("title:plan", "title:friday"),
            ("path:q3", "path:q4"),
            ("file:plan", "file:docs"),
            ("content:mona", "content:q3"),
            ("tag:work", "tag:wor"),
            ("tag:#Work/Launch", "tag:launch"),
            ("tag:\"big idea\"", "tag:big"),
            ("#wor", "#launch"),
            ("task-todo:", "task-done:"),
            ("-@untagged", "@untagged"),
            ("zebra OR mona", "zebra OR lion"),
            ("zebra OR mona -lion", "zebra OR mona -friday"),
            ("title:\"launch plan\"", "title:\"plan launch\""),
        ] {
            assert!(finds(yes), "{yes}");
            assert!(!finds(no), "{no}");
        }
    }

    #[test]
    fn a_search_that_is_not_finished_shows_all_notes() {
        for text in [
            "", "  ", "tag:", "path:\"", "OR", "mona OR", "OR mona", "\"",
        ] {
            assert!(finds(text), "{text:?}");
        }
    }

    #[test]
    fn a_lone_sign_is_text() {
        for sign in ["#", "-"] {
            assert!(finds(sign), "{sign}");
            assert!(!finds_in("plain words\n", sign), "{sign}");
        }
    }

    #[test]
    fn finds_open_and_done_tasks() {
        for (source, todo, done) in [
            ("- [ ] a\n", true, false),
            ("- [x] a\n", false, true),
            ("- [x] a\n- [ ] b\n", true, true),
            ("text\n", false, false),
        ] {
            assert_eq!(finds_in(source, "task-todo:"), todo, "{source}");
            assert_eq!(finds_in(source, "task-done:"), done, "{source}");
        }
    }

    #[test]
    fn only_plain_words_rank_a_title_first() {
        assert!(Search::parse("plan tag:work").in_title("launch plan"));
        assert!(!Search::parse("tag:work").in_title("launch plan"));
        assert!(!Search::parse("-plan").in_title("launch plan"));
        assert!(!Search::parse("plan zebra").in_title("launch plan"));
    }
}
