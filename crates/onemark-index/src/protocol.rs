//! The JSON protocol of the index: one request in, one answer out.
//!
//! The web worker and the Tauri shell both call [`handle`], so the
//! TypeScript client is the same on every platform.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::{rewrite_links, rewrite_tag, LinkChange, NoteIndex, Query};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Request {
    /// `[path, modifiedAt]` of every note; answers the paths to upsert.
    Sync {
        listing: Vec<(String, u64)>,
    },
    Upsert {
        path: String,
        source: String,
        modified_at: u64,
    },
    Query {
        query: Query,
    },
    Overview {
        #[serde(default)]
        workspace: Option<String>,
        #[serde(default)]
        hidden: Option<String>,
    },
    Resolve {
        target: String,
        from: String,
    },
    Backlinks {
        path: String,
    },
    /// Notes that name this one without a link.
    Mentions {
        path: String,
    },
    /// The links to change when `from` moves to `to`. Ask before the move.
    Relink {
        from: String,
        to: String,
    },
    /// The text with new links, or null when it must stay as it is.
    RewriteLinks {
        source: String,
        changes: Vec<LinkChange>,
    },
    /// The text with a renamed tag (or without it), or null.
    RewriteTag {
        source: String,
        from: String,
        to: Option<String>,
    },
    Graph,
}

pub fn handle(index: &mut NoteIndex, request: &str) -> Result<String, String> {
    let request: Request =
        serde_json::from_str(request).map_err(|e| format!("bad index request: {e}"))?;
    let answer = match request {
        Request::Sync { listing } => json!(index.sync(&listing)),
        Request::Upsert {
            path,
            source,
            modified_at,
        } => {
            index.upsert(&path, &source, modified_at);
            Value::Null
        }
        Request::Query { query } => json!(index.query(&query)),
        Request::Overview { workspace, hidden } => {
            json!(index.overview(workspace.as_deref(), hidden.as_deref()))
        }
        Request::Resolve { target, from } => json!(index.resolve(&target, &from)),
        Request::Backlinks { path } => json!(index.backlinks(&path)),
        Request::Mentions { path } => json!(index.mentions(&path)),
        Request::Relink { from, to } => json!(index.relink(&from, &to)),
        Request::RewriteLinks { source, changes } => json!(rewrite_links(&source, &changes)),
        Request::RewriteTag { source, from, to } => {
            json!(rewrite_tag(&source, &from, to.as_deref()))
        }
        Request::Graph => json!(index.graph().place()),
    };
    Ok(answer.to_string())
}

#[cfg(test)]
mod tests {
    use super::handle;
    use crate::NoteIndex;

    #[test]
    fn answers_the_client_protocol() {
        let mut index = NoteIndex::new();
        let mut ask = |request: &str| handle(&mut index, request).expect("answer");
        assert_eq!(
            ask(r#"{"op":"sync","listing":[["a.md",5]]}"#),
            r#"["a.md"]"#
        );
        ask(r##"{"op":"upsert","path":"a.md","source":"# A\n\n#x","modifiedAt":5}"##);
        let rows = ask(r#"{"op":"query","query":{"text":"a","byTitle":true}}"#);
        assert!(rows.contains(r#""modifiedAt":5"#), "{rows}");
        assert!(ask(r#"{"op":"overview"}"#).contains(r#""notes":1"#));
        assert!(ask(r#"{"op":"overview","workspace":"y"}"#).contains(r#""notes":0"#));
        assert_eq!(
            ask(r#"{"op":"resolve","target":"A","from":""}"#),
            r#""a.md""#
        );
        assert_eq!(ask(r#"{"op":"backlinks","path":"a.md"}"#), "[]");
        assert_eq!(ask(r#"{"op":"mentions","path":"a.md"}"#), "[]");
    }

    #[test]
    fn answers_the_requests_that_change_text() {
        let mut index = NoteIndex::new();
        index.upsert("a.md", "[[b]] #x\n", 1);
        index.upsert("b.md", "b\n", 1);
        let mut ask = |request: &str| handle(&mut index, request).expect("answer");
        assert_eq!(
            ask(r#"{"op":"relink","from":"b.md","to":"c.md"}"#),
            r#"[{"changes":[{"form":"wiki","from":"b","to":"c"}],"path":"a.md"}]"#
        );
        assert_eq!(
            ask(
                r#"{"op":"rewriteLinks","source":"[[b]]","changes":[{"form":"wiki","from":"b","to":"c"}]}"#
            ),
            r#""[[c]]""#
        );
        assert_eq!(
            ask(r##"{"op":"rewriteTag","source":"a #x","from":"x","to":null}"##),
            r#""a""#
        );
        assert_eq!(
            ask(r##"{"op":"rewriteTag","source":"a","from":"x","to":"y"}"##),
            "null"
        );
        let graph = ask(r#"{"op":"graph"}"#);
        assert!(graph.contains(r#""links":[[0,1]]"#), "{graph}");
        assert_eq!(graph.matches("],[").count(), 1, "two places: {graph}");
    }

    #[test]
    fn refuses_an_unknown_request() {
        assert!(handle(&mut NoteIndex::new(), r#"{"op":"drop"}"#).is_err());
    }
}
