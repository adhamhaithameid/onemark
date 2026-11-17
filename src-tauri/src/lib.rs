//! OneMark desktop shell — M2 (task 2.2 onward).
//!
//! The shell hosts the apps/web build and exposes the **native** engine
//! behind the same contract the WASM build serves on the web: `parse_markdown`
//! takes markdown source and returns the AST JSON exactly as
//! `crates/onemark-engine` emits it (byte-identical to the WASM build per
//! NFR-6 — asserted by this crate's determinism test against the shared
//! contract fixtures).
//!
//! Real M2 lands here next: FolderStorage via the dialog/fs plugins
//! (security-scoped bookmarks), native menus and `.md` file associations,
//! file watching.

use onemark_engine::{parse_to_json, ParseOptions};

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {} — from the OneMark shell", name)
}

/// Native parse (task 2.2): same engine, same options, same AST JSON shape
/// the web worker returns. `GFM` options are fixed at the boundary, matching
/// the web worker's lock.
#[tauri::command]
fn parse_markdown(source: &str) -> Result<serde_json::Value, String> {
    let json = parse_to_json(source, &ParseOptions::gfm());
    serde_json::from_str(&json).map_err(|e| format!("engine emitted invalid JSON: {e}"))
}

/// Dev-server origin, as a `(scheme, host, port)` triple: `build.devUrl` in
/// tauri.conf.json. Allowed only in dev builds; release folds the check out.
const DEV_ORIGIN: (&str, Option<&str>, Option<u16>) = ("http", Some("localhost"), Some(5173));

/// TM-002 (onemark-5bw.6), gate 1: every top-level webview navigation passes
/// here, and only the app's own origin gets through. A hostile document that
/// still gets a click past the preview's link policy
/// (`apps/web/src/link-policy.ts`, gate 2) must not replace the app in the
/// webview; this handler refuses it. The OS opener plugin is the only route
/// out, and it never navigates this webview.
///
/// Production serves the app bundle from its own origin — `tauri://localhost`
/// (WebKit custom protocol on macOS/Linux/Android) or `http(s)://tauri.localhost`
/// (WebView2 on Windows). Host and port compare exactly, so lookalike hosts
/// (`tauri://localhost.evil.com`) fail the match.
fn is_allowed_navigation(url: &tauri::Url) -> bool {
    let origin = (url.scheme(), url.host_str(), url.port());
    matches!(
        origin,
        ("tauri", Some("localhost"), None)
            | ("http", Some("tauri.localhost"), None)
            | ("https", Some("tauri.localhost"), None)
    ) || (cfg!(debug_assertions) && origin == DEV_ORIGIN)
}

/// TM-002 (onemark-5bw.6), gate 1: a plugin-level navigation veto. Tauri 2
/// puts `on_navigation` on webview builders and on the plugin trait, not on
/// `tauri::Builder`; the plugin hook runs for every webview the app creates,
/// including the main window from tauri.conf.json, so the policy cannot be
/// bypassed by a window the shell did not build itself.
struct LinkPolicyNavigationGate;

impl<R: tauri::Runtime> tauri::plugin::Plugin<R> for LinkPolicyNavigationGate {
    fn name(&self) -> &'static str {
        "onemark-link-policy-navigation-gate"
    }

    fn on_navigation(&mut self, _webview: &tauri::Webview<R>, url: &tauri::Url) -> bool {
        is_allowed_navigation(url)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // TM-002 (onemark-5bw.6), gate 1: refuse any top-level navigation away
        // from the app origin (see `LinkPolicyNavigationGate`).
        .plugin(LinkPolicyNavigationGate)
        // Tasks 2.3–2.4: dialog picks the folder, fs reads/writes it. Files the
        // user picks are auto-scoped at runtime — no broad filesystem access.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // TM-002 (onemark-5bw.6), gate 2: the preview hands a reader-confirmed
        // external link to the OS browser through this plugin; the capability
        // (capabilities/default.json) restricts it to http/https/mailto.
        .plugin(tauri_plugin_opener::init())
        // Task 2.5: a native Edit menu — without it macOS loses copy/paste in
        // the CodeMirror source pane (webview text editing routes through the
        // menu's action targets).
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                use tauri::menu::{MenuBuilder, PredefinedMenuItem, SubmenuBuilder};
                let edit = SubmenuBuilder::new(app, "Edit")
                    .undo()
                    .redo()
                    .separator()
                    .cut()
                    .copy()
                    .paste()
                    .select_all()
                    .build()?;
                let window = SubmenuBuilder::new(app, "Window")
                    .minimize()
                    .maximize()
                    .close_window()
                    .build()?;
                let menu = MenuBuilder::new(app)
                    .item(&PredefinedMenuItem::about(app, None, None)?)
                    .item(&edit)
                    .item(&window)
                    .build()?;
                app.set_menu(menu)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![greet, parse_markdown])
        .run(tauri::generate_context!())
        .expect("error while running OneMark shell");
}

#[cfg(test)]
mod navigation {
    //! TM-002 (onemark-5bw.6): pins the navigation gate's rule table. `cargo
    //! test` runs the dev profile, so `cfg!(debug_assertions)` is true here and
    //! the dev-server cases assert the dev behaviour; a release build folds the
    //! `cfg!` constant to false and refuses those same URLs.

    use super::is_allowed_navigation;

    fn allows(url: &str) -> bool {
        is_allowed_navigation(&url.parse().expect("test URL must parse"))
    }

    #[test]
    fn the_app_origin_is_allowed_in_every_webview_flavour() {
        for url in [
            "tauri://localhost/",
            "tauri://localhost/index.html",
            "http://tauri.localhost/index.html",
            "https://tauri.localhost/",
        ] {
            assert!(allows(url), "app origin must be allowed: {url}");
        }
    }

    #[test]
    fn the_dev_server_is_allowed_in_dev_builds() {
        for url in [
            "http://localhost:5173/",
            "http://localhost:5173/assets/app.js",
        ] {
            assert!(allows(url), "dev server must be allowed in dev: {url}");
        }
    }

    #[test]
    fn foreign_and_lookalike_navigations_are_refused() {
        for url in [
            "https://evil.example/phish",
            "http://evil.example/",
            "file:///etc/passwd",
            "mailto:attacker@example.com",
            "data:text/html,<p>no</p>",
            "about:blank",
            "tauri://localhost.evil.com/",     // host compares exactly
            "http://localhost.evil.com:5173/", // right port, wrong host
            "http://localhost:6273/",          // right host, wrong port
            "https://localhost:5173/",         // wrong scheme on the dev host
        ] {
            assert!(!allows(url), "foreign navigation must be refused: {url}");
        }
    }
}

#[cfg(test)]
mod determinism {
    //! Task 2.7 groundwork: the shell's native engine must produce AST JSON
    //! byte-identical to what the TypeScript contract suite asserts against.
    //! The fixtures are generated by `crates/onemark-engine`'s dump example —
    //! the same files `packages/engine/test/contract.test.ts` checks.

    use super::parse_to_json;
    use onemark_engine::ParseOptions;
    use std::fs;
    use std::path::PathBuf;

    /// Mirrors `crates/onemark-engine/examples/dump_fixtures.rs`. Kept in sync
    /// deliberately: a divergence here is exactly what the test exists to catch.
    const FIXTURES: &[(&str, &str)] = &[
        ("heading", "# hello\n"),
        ("gfm_table", "| a | b |\n|:--|--:|\n| 1 | 2 |\n"),
        ("task_list", "- [x] done\n- [ ] todo\n"),
        ("alert", "> [!WARNING]\n> careful\n"),
        ("math", "$x^2$\n\n$$y = 1$$\n"),
        ("frontmatter", "---\ntitle: hi\n---\n\n# body\n"),
        ("code_block", "```rust\nfn main() {}\n```\n"),
        ("footnote", "text[^a]\n\n[^a]: note\n"),
    ];

    fn fixtures_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packages/engine/test/fixtures")
    }

    #[test]
    fn native_ast_is_structurally_identical_to_the_contract_fixtures() {
        let dir = fixtures_dir();
        for (name, source) in FIXTURES {
            let path = dir.join(format!("{name}.json"));
            let raw = fs::read_to_string(&path)
                .unwrap_or_else(|e| panic!("fixture {} missing: {e}", path.display()));
            let expected: serde_json::Value =
                serde_json::from_str(&raw).expect("fixture is valid JSON");
            let actual: serde_json::Value =
                serde_json::from_str(&parse_to_json(source, &ParseOptions::gfm()))
                    .expect("engine emitted valid JSON");
            assert_eq!(
                actual, expected,
                "native engine AST diverged from the contract fixture for {name}"
            );
        }
    }

    #[test]
    fn every_dumped_fixture_has_a_determinism_case() {
        // The mirror must not silently rot: the dump example's manifest lists
        // every fixture it emitted; each must appear in the mirror above.
        let manifest_path = fixtures_dir().join("manifest.json");
        let raw = fs::read_to_string(&manifest_path).expect("fixture manifest readable");
        let manifest: serde_json::Value = serde_json::from_str(&raw).expect("manifest is JSON");
        let names: Vec<String> = manifest
            .as_array()
            .expect("manifest is an array")
            .iter()
            .filter_map(|e| e.get("name").and_then(|n| n.as_str()).map(String::from))
            .collect();
        let mirrored: Vec<String> = FIXTURES.iter().map(|(n, _)| n.to_string()).collect();
        let mut a = names.clone();
        let mut b = mirrored.clone();
        a.sort();
        b.sort();
        assert_eq!(a, b, "fixture set changed: update the shell's determinism mirror");
    }
}
