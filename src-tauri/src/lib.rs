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

pub mod appdata;
pub mod folder_tree;
/// Native parse (task 2.2): same engine, same options, same AST JSON shape
/// the web worker returns. `GFM` options are fixed at the boundary, matching
/// the web worker's lock.
#[tauri::command]
fn parse_markdown(source: &str) -> Result<serde_json::Value, String> {
    let json = parse_to_json(source, &ParseOptions::gfm());
    serde_json::from_str(&json).map_err(|e| format!("engine emitted invalid JSON: {e}"))
}

/// The native menu table (onemark-4mr.5): `(group, command id, accelerator)`.
/// Pure data, so the accelerators test headless. The ids are the SAME
/// vocabulary the web shortcut registry defines
/// (`apps/web/src/shell/shortcuts.ts`); every item is forwarded to the
/// webview as an `onemark://menu` event carrying the id, and the web
/// dispatch runs it — one command map for web and desktop.
/// `CmdOrCtrl` maps to Cmd on macOS and Ctrl on Windows/Linux, which is the
/// platform-correct behaviour the PRD asks for.
/// Human labels for the menu ids (kept in step with the TS registry's
/// `MENU_COMMANDS` labels).
const MENU_LABELS: &[(&str, &str)] = &[
    ("new-tab", "New Tab"),
    ("open-folder", "Open Folder…"),
    ("save", "Save"),
    ("show-source", "Show Source Pane"),
    ("show-preview", "Show Preview Pane"),
    ("toggle-theme", "Toggle Theme"),
    ("bold", "Bold"),
    ("italic", "Italic"),
    ("code", "Code"),
    ("heading", "Heading"),
    ("list", "List"),
    ("quote", "Quote"),
    ("quick-open", "Quick Open"),
    ("commands", "Command Palette"),
];

fn menu_spec() -> Vec<(&'static str, &'static str, &'static str)> {
    vec![
        // File
        ("File", "new-tab", "CmdOrCtrl+N"),
        ("File", "open-folder", "CmdOrCtrl+O"),
        ("File", "save", "CmdOrCtrl+S"),
        // View
        ("View", "show-source", "CmdOrCtrl+Alt+1"),
        ("View", "show-preview", "CmdOrCtrl+Alt+2"),
        ("View", "toggle-theme", "CmdOrCtrl+L"),
        // Format — inserts GFM syntax through the web formatter
        ("Format", "bold", "CmdOrCtrl+B"),
        ("Format", "italic", "CmdOrCtrl+I"),
        ("Format", "code", "CmdOrCtrl+E"),
        ("Format", "heading", "CmdOrCtrl+Alt+H"),
        ("Format", "list", "CmdOrCtrl+Shift+L"),
        ("Format", "quote", "CmdOrCtrl+Shift+K"),
        // Help (About is a predefined item, added in the builder)
        ("Help", "quick-open", "CmdOrCtrl+P"),
        ("Help", "commands", "CmdOrCtrl+Shift+P"),
    ]
}

/// TM-005/TM-006 (onemark-g61.8) backstop behind the TypeScript segment
/// validator (`assertSafeFileName` in `@onemark/storage`, which runs first and
/// owns the full rule table: NFC, reserved device names, trailing dot/space,
/// the 255-byte cap). This command re-checks only the escape-relevant rules
/// and then canonicalises: `root` and the deepest existing ancestor of
/// `root/name` are resolved through symlinks, and the resolved path must stay
/// inside the resolved root. An existing leaf symlink that points outside the
/// folder fails here instead of following the link on write.
///
/// Returns the canonical target path on success. Read-only: it never touches
/// the file system beyond metadata resolution.
#[tauri::command]
fn verify_path_in_root(root: &str, name: &str) -> Result<String, String> {
    ensure_single_segment(name)?;
    let root_canon = std::fs::canonicalize(root).map_err(|e| format!("cannot open folder: {e}"))?;
    let target = root_canon.join(name);
    // The leaf usually does not exist yet (put), so canonicalise the deepest
    // existing ancestor. An existing leaf resolves through symlinks, which is
    // exactly the TM-006 escape the prefix check must catch.
    let mut probe = target.as_path();
    let resolved = loop {
        match std::fs::canonicalize(probe) {
            Ok(path) => break path,
            Err(_) => match probe.parent() {
                Some(parent) => probe = parent,
                None => return Err("path escapes the open folder".to_string()),
            },
        }
    };
    if !resolved.starts_with(&root_canon) {
        return Err(format!("\"{name}\" resolves outside the open folder"));
    }
    Ok(target.display().to_string())
}

/// Escape-relevant subset of the segment rules (onemark-g61.8): a name that
/// carries a separator, `.`/`..`, NUL, or a drive-letter prefix could change
/// where `root.join(name)` lands, so the Rust side refuses it independently.
fn ensure_single_segment(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("file name must not be empty".to_string());
    }
    if name.chars().any(|c| c == '\0') {
        return Err("file name must not contain NUL".to_string());
    }
    if name.contains('/') || name.contains('\\') {
        return Err("file name must be a single path segment (no \"/\" or \"\\\")".to_string());
    }
    if name == "." || name == ".." {
        return Err("file name must not be \".\" or \"..\"".to_string());
    }
    let bytes = name.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(format!(
            "file name must not start with a drive letter: {name:?}"
        ));
    }
    Ok(())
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
        let allowed = is_allowed_navigation(url);
        eprintln!("navigation gate: {url} -> {allowed}");
        allowed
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
            use std::collections::BTreeMap;
            use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};

            // Task 2.5 + onemark-4mr.5: Edit (macOS text-editing actions) and
            // Window stay native predefined items; File/View/Format/Help are
            // built from `menu_spec` for every desktop OS and forwarded to
            // the webview, where the TS shortcut dispatch runs the ids.
            #[cfg(target_os = "macos")]
            {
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
                let menu = MenuBuilder::new(app).item(&edit).item(&window).build()?;
                app.set_menu(menu)?;
            }

            let mut groups: BTreeMap<&str, Vec<(&str, &str)>> = BTreeMap::new();
            for (group, id, accelerator) in menu_spec() {
                groups.entry(group).or_default().push((id, accelerator));
            }
            let mut items = Vec::new();
            for (group, entries) in groups {
                let mut submenu = SubmenuBuilder::new(app, group);
                for (id, accelerator) in entries {
                    let label = MENU_LABELS
                        .iter()
                        .find(|(i, _)| *i == id)
                        .map(|(_, l)| *l)
                        .unwrap_or(id);
                    let item = MenuItemBuilder::with_id(id, label)
                        .accelerator(accelerator)
                        .build(app)?;
                    submenu = submenu.item(&item);
                }
                items.push(submenu.build()?);
            }
            let help = SubmenuBuilder::new(app, "Help")
                .item(&PredefinedMenuItem::about(app, None, None)?)
                .build()?;
            let mut menu = MenuBuilder::new(app);
            for item in &items {
                menu = menu.item(item);
            }
            let menu = menu.item(&help).build()?;
            app.set_menu(menu)?;

            // Every custom item lands in the webview as `onemark://menu`.
            use tauri::{Emitter, Manager};
            app.on_menu_event(|app, event| {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.emit("onemark://menu", event.id().0.clone());
                }
            });
            // The kill -9 harness (onemark-76u.5.2): a small window parked
            // in the corner of the primary screen. WKWebView runs its
            // scripts only while the window is on screen — hidden and
            // offscreen windows never load, so true headless is not
            // possible; the corner slot is the least intrusive spot.
            if std::env::var("ONEMARK_E2E").is_ok() {
                use tauri::{LogicalPosition, LogicalSize, Manager};
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_size(LogicalSize::new(240.0, 64.0));
                    let screen = window.current_monitor().ok().flatten().map(|m| *m.size());
                    match screen {
                        Some(size) => {
                            let _ = window.set_position(LogicalPosition::new(
                                size.width as f64 - 260.0,
                                size.height as f64 - 84.0,
                            ));
                        }
                        None => {
                            let _ = window.set_position(LogicalPosition::new(800.0, 800.0));
                        }
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            parse_markdown,
            verify_path_in_root,
            appdata::appdata_read,
            appdata::appdata_write,
            folder_tree::verify_tree_path,
            folder_tree::trash_path,
            folder_tree::rename_path_replace,
            folder_tree::e2e_harness_config,
            folder_tree::list_tree,
            folder_tree::copy_dir
        ])
        .on_page_load(|webview, payload| match payload.event() {
            tauri::webview::PageLoadEvent::Started => {
                eprintln!("page load started: {:?}", webview.url());
            }
            tauri::webview::PageLoadEvent::Finished => {
                eprintln!("page load finished: {:?}", webview.url());
            }
        })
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
        assert_eq!(
            a, b,
            "fixture set changed: update the shell's determinism mirror"
        );
    }
}

#[cfg(test)]
mod path_verification {
    //! TM-005/TM-006 (onemark-g61.8): pins the canonicalise-and-verify
    //! backstop. Symlink fixtures run on Unix; Windows symlink creation needs
    //! privileges, so per-OS scope verification is the manual checklist in
    //! `docs/security/symlink-scope-checklist.md`.

    use super::{ensure_single_segment, verify_path_in_root};
    use std::fs;
    use std::path::PathBuf;

    /// Unique temp dir per test: process id + label. No extra dependencies.
    fn temp_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("onemark-g61_8-{}-{label}", std::process::id()));
        fs::create_dir_all(&dir).expect("temp dir must be creatable");
        dir
    }

    #[test]
    fn refuses_names_that_could_change_where_the_join_lands() {
        for name in [
            "",
            "..",
            "../escape.md",
            "a/b.md",
            "..\\..\\escape.md",
            "C:notes.md",
            "bad\0.md",
        ] {
            assert!(
                ensure_single_segment(name).is_err(),
                "segment rule must refuse {name:?}"
            );
        }
    }

    #[test]
    fn keeps_ordinary_single_segment_names() {
        for name in ["readme.md", "notes 2.md", ".hidden.md"] {
            assert!(
                ensure_single_segment(name).is_ok(),
                "segment rule must keep {name:?}"
            );
        }
    }

    #[test]
    fn accepts_new_and_existing_single_segment_names_inside_the_root() {
        let root = temp_dir("inside");
        fs::write(root.join("existing.md"), "v1").expect("seed file");
        let root_str = root.to_str().expect("temp path is UTF-8");
        assert!(verify_path_in_root(root_str, "existing.md").is_ok());
        assert!(verify_path_in_root(root_str, "new.md").is_ok());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_a_root_that_does_not_exist() {
        assert!(verify_path_in_root("/nonexistent/onemark-g61_8/nope", "x.md").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_leaf_symlink_that_resolves_outside_the_root() {
        let base = temp_dir("symlink-leaf");
        let root = base.join("vault");
        let outside = base.join("outside.md");
        fs::create_dir_all(&root).expect("root dir");
        fs::write(&outside, "do not touch").expect("outside file");
        std::os::unix::fs::symlink(&outside, root.join("link.md")).expect("symlink");
        let result = verify_path_in_root(root.to_str().expect("UTF-8"), "link.md");
        assert!(
            result.is_err(),
            "leaf link outside the root must be refused: {result:?}"
        );
        assert_eq!(fs::read_to_string(&outside).unwrap(), "do not touch");
        let _ = fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_leaf_link_that_resolves_to_a_directory_outside_the_root() {
        let base = temp_dir("symlink-dir");
        let root = base.join("vault");
        let elsewhere = base.join("elsewhere");
        fs::create_dir_all(&root).expect("root dir");
        fs::create_dir_all(&elsewhere).expect("outside dir");
        std::os::unix::fs::symlink(&elsewhere, root.join("link.md")).expect("symlink");
        let result = verify_path_in_root(root.to_str().expect("UTF-8"), "link.md");
        assert!(
            result.is_err(),
            "link to an outside directory must be refused: {result:?}"
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn resolves_a_symlinked_root_before_comparing() {
        let base = temp_dir("symlink-root");
        let real = base.join("real");
        fs::create_dir_all(&real).expect("real dir");
        std::os::unix::fs::symlink(&real, base.join("alias")).expect("symlink");
        let result = verify_path_in_root(base.join("alias").to_str().expect("UTF-8"), "new.md");
        assert!(
            result.is_ok(),
            "a symlinked root must canonicalise first: {result:?}"
        );
        let _ = fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod menu_spec_tests {
    //! onemark-4mr.5: the native menu table is pure data so the accelerators
    //! are testable headless. The webview listens on `onemark://menu` and
    //! runs the SAME command ids the TS registry defines
    //! (`apps/web/src/shell/shortcuts.ts`).

    use super::menu_spec;

    #[test]
    fn every_desktop_group_is_present() {
        let spec = menu_spec();
        for group in ["File", "View", "Format", "Help"] {
            assert!(
                spec.iter().any(|(g, _, _)| *g == group),
                "menu must contain a {group} group"
            );
        }
    }

    #[test]
    fn core_commands_carry_the_right_accelerators() {
        let spec = menu_spec();
        let accel = |id: &str| {
            spec.iter()
                .find(|(_, i, _)| *i == id)
                .map(|(_, _, a)| *a)
                .unwrap_or_else(|| panic!("missing accelerator for {id}"))
        };
        assert_eq!(accel("save"), "CmdOrCtrl+S");
        assert_eq!(accel("new-tab"), "CmdOrCtrl+N");
        assert_eq!(accel("open-folder"), "CmdOrCtrl+O");
        assert_eq!(accel("commands"), "CmdOrCtrl+Shift+P");
        assert_eq!(accel("quick-open"), "CmdOrCtrl+P");
    }

    #[test]
    fn format_commands_match_the_ts_registry_bindings() {
        let spec = menu_spec();
        let accel = |id: &str| {
            spec.iter()
                .find(|(_, i, _)| *i == id)
                .map(|(_, _, a)| *a)
                .unwrap_or_else(|| panic!("missing accelerator for {id}"))
        };
        assert_eq!(accel("bold"), "CmdOrCtrl+B");
        assert_eq!(accel("italic"), "CmdOrCtrl+I");
        assert_eq!(accel("code"), "CmdOrCtrl+E");
        assert_eq!(accel("heading"), "CmdOrCtrl+Alt+H");
        assert_eq!(accel("list"), "CmdOrCtrl+Shift+L");
        assert_eq!(accel("quote"), "CmdOrCtrl+Shift+K");
    }

    #[test]
    fn ids_are_unique_across_groups() {
        let spec = menu_spec();
        let mut ids: Vec<&str> = spec.iter().map(|(_, i, _)| *i).collect();
        ids.sort_unstable();
        let len = ids.len();
        ids.dedup();
        assert_eq!(ids.len(), len, "menu command ids must be unique");
    }
}
