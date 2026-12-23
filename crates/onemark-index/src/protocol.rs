//! The JSON protocol of the index: one request in, one answer out.
//!
//! The web worker and the Tauri shell both call [`handle`], so the
//! TypeScript client is the same on every platform.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::{NoteIndex, Query};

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
    Overview,
    Resolve {
        target: String,
        from: String,
    },
    Backlinks {
        path: String,
    },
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
        Request::Overview => json!(index.overview()),
        Request::Resolve { target, from } => json!(index.resolve(&target, &from)),
        Request::Backlinks { path } => json!(index.backlinks(&path)),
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
        assert!(ask(r#"{"op":"overview"}"#).contains(r#""openTasks":0"#));
        assert_eq!(
            ask(r#"{"op":"resolve","target":"A","from":""}"#),
            r#""a.md""#
        );
        assert_eq!(ask(r#"{"op":"backlinks","path":"a.md"}"#), "[]");
    }

    #[test]
    fn refuses_an_unknown_request() {
        assert!(handle(&mut NoteIndex::new(), r#"{"op":"drop"}"#).is_err());
    }
}
