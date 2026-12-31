//! `onemark://` links: how Apple's Shortcuts app, and with it Siri, starts an
//! action. Rust only keeps a link until the window takes it, because a link
//! can also start the app. `apps/web/src/app-links.ts` reads what it means.

use std::sync::Mutex;

use tauri::{State, WebviewWindow};

/// More links than this at once are not from a person.
const MOST_WAITING: usize = 20;
/// Longer than any note that comes in a link; `app-links.ts` cuts the text.
const MOST_BYTES: usize = 200_000;

#[derive(Default)]
pub struct Links(Mutex<Vec<String>>);

impl Links {
    /// Keeps the link. False when it is not one of ours, or too much.
    pub fn add(&self, url: &str) -> bool {
        let is_ours = url
            .get(..8)
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case("onemark:"));
        let Ok(mut waiting) = self.0.lock() else {
            return false;
        };
        let is_kept = is_ours && url.len() <= MOST_BYTES && waiting.len() < MOST_WAITING;
        if is_kept {
            waiting.push(url.to_string());
        }
        is_kept
    }

    fn take(&self) -> Vec<String> {
        self.0
            .lock()
            .map(|mut waiting| std::mem::take(&mut *waiting))
            .unwrap_or_default()
    }
}

/// The links that wait. Only the main window has a library for them.
#[tauri::command]
pub fn library_take_links(window: WebviewWindow, links: State<'_, Links>) -> Vec<String> {
    if window.label() == "main" {
        links.take()
    } else {
        Vec::new()
    }
}

/// The system opened a link with the app.
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub fn open(app: &tauri::AppHandle, url: &str) {
    use tauri::{Emitter, Manager};
    if !app.state::<Links>().add(url) {
        return;
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.emit("onemark://link", ());
        #[cfg(desktop)]
        let _ = main.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::{Links, MOST_BYTES, MOST_WAITING};

    #[test]
    fn keeps_a_link_until_it_is_taken_once() {
        let links = Links::default();
        assert!(links.add("onemark://daily"));
        assert!(links.add("ONEMARK://quick-note?text=a"));
        assert_eq!(
            links.take(),
            ["onemark://daily", "ONEMARK://quick-note?text=a"]
        );
        assert!(links.take().is_empty());
    }

    #[test]
    fn refuses_other_schemes_and_floods() {
        let links = Links::default();
        for url in [
            "https://x.example",
            "file:///etc/passwd",
            "one",
            "onemark",
            "ééééé",
        ] {
            assert!(!links.add(url), "{url}");
        }
        assert!(!links.add(&format!("onemark://{}", "a".repeat(MOST_BYTES))));
        for _ in 0..MOST_WAITING {
            assert!(links.add("onemark://daily"));
        }
        assert!(!links.add("onemark://daily"));
    }
}
