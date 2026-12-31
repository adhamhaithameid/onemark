//! The OneMark shell.
//!
//! One Tauri 2 shell for macOS, Windows, Linux, iOS and Android. It hosts the
//! apps/web build, and it owns everything that touches the disk: the library
//! folder (`library`), the path checks (`folder_tree`) and the app data
//! (`appdata`).

#[cfg(test)]
use onemark_engine::parse_to_json;

pub mod appdata;
pub mod folder_tree;
pub mod library;
pub mod links;

/// The macOS menu: `(group, command id, label, accelerator)`. The ids are
/// the vocabulary of `apps/web/src/shell/shortcuts.ts`; each item sends its
/// id to the webview as `onemark://menu`, and one dispatcher runs it.
///
/// Only macOS gets a native menu, because macOS requires one. On every other
/// platform the same shortcuts work through the webview, and the window
/// shows the same single interface.
#[cfg(any(target_os = "macos", test))]
const MENU: &[(&str, &str, &str, &str)] = &[
    ("File", "new-tab", "New Note", "CmdOrCtrl+N"),
    ("File", "quick-note", "Quick Notes", "CmdOrCtrl+Shift+J"),
    ("File", "daily-note", "Daily Note", "CmdOrCtrl+Alt+Y"),
    ("File", "open-folder", "Open Folder…", "CmdOrCtrl+O"),
    ("File", "quick-open", "Quick Open…", "CmdOrCtrl+P"),
    ("File", "save", "Save", "CmdOrCtrl+S"),
    ("View", "find", "Find in Note", "CmdOrCtrl+F"),
    (
        "View",
        "toggle-edit",
        "Switch Read and Edit",
        "CmdOrCtrl+Shift+E",
    ),
    ("View", "text-bigger", "Bigger Text", "CmdOrCtrl+="),
    ("View", "text-smaller", "Smaller Text", "CmdOrCtrl+-"),
    ("View", "text-normal", "Normal Text Size", "CmdOrCtrl+0"),
    ("View", "info", "Contents and Links", "CmdOrCtrl+Shift+A"),
    ("View", "info-contents", "Go to Contents", "Ctrl+4"),
    ("View", "info-links", "Go to Links to This Note", "Ctrl+5"),
    (
        "View",
        "info-details",
        "Go to Details of This Note",
        "Ctrl+6",
    ),
    (
        "File",
        "read-only",
        "Protect Note From Changes",
        "CmdOrCtrl+Alt+R",
    ),
    ("View", "typewriter", "Typewriter Mode", "Ctrl+Cmd+T"),
    (
        "View",
        "toggle-library",
        "Show or Hide the Library",
        "Ctrl+Cmd+S",
    ),
    (
        "View",
        "toggle-list",
        "Show or Hide the Note List",
        "Ctrl+Cmd+L",
    ),
    (
        "View",
        "toggle-sidebar",
        "Show or Hide Both Sidebars",
        "CmdOrCtrl+\\",
    ),
    ("View", "columns-1", "Show Note Only", "Ctrl+1"),
    ("View", "columns-2", "Show List and Note", "Ctrl+2"),
    ("View", "columns-3", "Show Library, List and Note", "Ctrl+3"),
    ("View", "back", "Back", "CmdOrCtrl+Alt+Left"),
    ("View", "forward", "Forward", "CmdOrCtrl+Alt+Right"),
    ("View", "search", "Search Notes", "CmdOrCtrl+Shift+F"),
    ("View", "commands", "Command Palette…", "CmdOrCtrl+Shift+P"),
    ("View", "graph", "Graph", "CmdOrCtrl+Shift+G"),
    ("View", "toggle-theme", "Change Theme", "CmdOrCtrl+Shift+D"),
    ("Format", "dictate", "Voice Typing", "CmdOrCtrl+Shift+M"),
    ("Format", "bold", "Bold", "CmdOrCtrl+B"),
    ("Format", "italic", "Italic", "CmdOrCtrl+I"),
    ("Format", "code", "Code", "CmdOrCtrl+E"),
    ("Format", "heading", "Heading", "CmdOrCtrl+Alt+H"),
    ("Format", "list", "List", "CmdOrCtrl+Shift+L"),
    ("Format", "quote", "Quote", "CmdOrCtrl+Shift+K"),
];

#[cfg(target_os = "macos")]
fn install_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, Submenu, SubmenuBuilder};
    use tauri::{Emitter, Manager, Wry};

    let settings = MenuItemBuilder::with_id("settings", "Settings…")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;
    let own = SubmenuBuilder::new(app, "OneMark")
        .about(None)
        .separator()
        .item(&settings)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let group = |name: &str| -> tauri::Result<Submenu<Wry>> {
        let mut submenu = SubmenuBuilder::new(app, name);
        for (_, id, label, accelerator) in MENU.iter().filter(|(g, ..)| *g == name) {
            let item = MenuItemBuilder::with_id(*id, *label)
                .accelerator(accelerator)
                .build(app)?;
            submenu = submenu.item(&item);
        }
        submenu.build()
    };
    // Copy and paste inside the webview go through these native items.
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
        .fullscreen()
        .separator()
        .close_window()
        .build()?;
    let menu = MenuBuilder::new(app)
        .items(&[
            &own,
            &group("File")?,
            &edit,
            &group("View")?,
            &group("Format")?,
            &window,
        ])
        .build()?;
    // One call: a second `set_menu` would replace the Edit menu and with it
    // copy and paste.
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        let windows = app.webview_windows();
        let focused = windows.values().find(|w| w.is_focused().unwrap_or(false));
        if let Some(window) = focused.or_else(|| windows.get("main")) {
            let _ = window.emit_to(window.label(), "onemark://menu", event.id().0.clone());
        }
    });
    Ok(())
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
        is_allowed_navigation(url)
    }
}

/// The files of a second start. Its paths can be relative to its own folder;
/// the first argument is the program.
#[cfg(any(target_os = "windows", target_os = "linux", test))]
fn files_of_start(arguments: &[String], folder: &std::path::Path) -> Vec<std::path::PathBuf> {
    let files = arguments.iter().skip(1).filter(|a| !a.starts_with('-'));
    files.map(|file| folder.join(file)).collect()
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn open_second_start(app: &tauri::AppHandle, arguments: &[String], folder: &std::path::Path) {
    use tauri::Manager;
    let files = files_of_start(arguments, folder);
    if files.is_empty() {
        // The user started the app again: show the one that runs.
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
    library::open_paths(app, files);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // The first plugin, as its docs ask: a second start must end before
    // anything opens the library.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(
        |app, arguments, folder| open_second_start(app, &arguments, folder.as_ref()),
    ));
    builder
        // TM-002 (onemark-5bw.6), gate 1: refuse any top-level navigation away
        // from the app origin (see `LinkPolicyNavigationGate`).
        .plugin(LinkPolicyNavigationGate)
        .plugin(tauri_plugin_dialog::init())
        // The fs plugin only watches the library folder. Reads and writes go
        // through the guarded commands in `library`.
        .plugin(tauri_plugin_fs::init())
        // TM-002 (onemark-5bw.6), gate 2: a link that the reader confirmed
        // opens in the system browser; the capability allows http, https and
        // mailto only.
        .plugin(tauri_plugin_opener::init())
        .manage(library::Library::default())
        .manage(links::Links::default())
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            install_menu(_app)?;
            // Windows and Linux pass an opened file as an argument.
            #[cfg(all(desktop, not(target_os = "macos")))]
            library::open_paths(
                _app.handle(),
                std::env::args_os().skip(1).map(std::path::PathBuf::from),
            );
            #[cfg(desktop)]
            park_harness_window(_app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            appdata::appdata_read,
            appdata::appdata_write,
            folder_tree::e2e_harness_config,
            library::library_launch,
            library::library_open_window,
            library::library_pick,
            library::library_begin,
            library::library_open_files,
            library::library_reopen,
            library::library_index_folder,
            library::library_index_files,
            library::library_index,
            library::library_list_tree,
            library::library_list_dir,
            library::library_verify,
            library::library_read,
            library::library_write,
            library::library_exists,
            library::library_stat,
            library::library_make_dir,
            library::library_rename,
            library::library_replace,
            library::library_copy_file,
            library::library_copy_dir,
            library::library_remove,
            library::library_trash,
            library::library_read_image,
            library::library_write_image,
            library::library_export,
            library::library_show_export,
            links::library_take_links,
        ])
        .build(tauri::generate_context!())
        .expect("error while building the OneMark shell")
        .run(|_app, _event| {
            // macOS sends opened files as an event, also after the start.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = _event {
                let (links, _files): (Vec<_>, Vec<_>) =
                    urls.iter().partition(|url| url.scheme() == "onemark");
                for link in links {
                    links::open(_app, link.as_str());
                }
                #[cfg(target_os = "macos")]
                library::open_paths(
                    _app,
                    _files.iter().filter_map(|url| url.to_file_path().ok()),
                );
            }
        });
}

/// The kill -9 harness (onemark-76u.5.2) needs a window on screen, because
/// WKWebView does not run scripts in a hidden one. This parks a small window
/// in the corner of the screen.
#[cfg(desktop)]
fn park_harness_window(app: &tauri::App) {
    use tauri::{LogicalPosition, LogicalSize, Manager};
    if std::env::var("ONEMARK_E2E").is_err() {
        return;
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _ = window.set_size(LogicalSize::new(240.0, 64.0));
    let screen = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| m.size().to_logical(m.scale_factor()));
    let corner = screen.unwrap_or(LogicalSize::new(1060.0, 884.0));
    let _ = window.set_position(LogicalPosition::new(
        corner.width - 260.0,
        corner.height - 84.0,
    ));
}

#[cfg(test)]
mod second_start {
    use super::files_of_start;
    use std::path::{Path, PathBuf};

    #[test]
    fn takes_the_files_and_not_the_program_or_its_flags() {
        let arguments = ["onemark", "a.md", "--flag", "sub/b.md"].map(String::from);
        let files = files_of_start(&arguments, Path::new("notes"));
        let expected = ["notes/a.md", "notes/sub/b.md"].map(PathBuf::from);
        assert_eq!(files, expected);
        assert!(files_of_start(&arguments[..1], Path::new("notes")).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn keeps_a_full_path() {
        let arguments = ["onemark", "/tmp/a.md"].map(String::from);
        let files = files_of_start(&arguments, Path::new("notes"));
        assert_eq!(files, [PathBuf::from("/tmp/a.md")]);
    }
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
    //! TM-005 (onemark-g61.8): one path segment. The whole-path checks, with
    //! their symlink fixtures, are in `folder_tree`.

    use super::ensure_single_segment;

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
}

#[cfg(test)]
mod menu_tests {
    use super::MENU;

    #[test]
    fn ids_and_shortcuts_are_unique() {
        let ids: Vec<&str> = MENU.iter().map(|item| item.1).collect();
        let shortcuts: Vec<&str> = MENU.iter().map(|item| item.3).collect();
        for mut values in [ids, shortcuts] {
            values.sort_unstable();
            let count = values.len();
            values.dedup();
            assert_eq!(values.len(), count);
        }
    }

    #[test]
    fn the_menu_and_the_webview_share_ids_and_labels() {
        let registry = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../apps/web/src/shell/shortcuts.ts"),
        )
        .expect("the TypeScript registry is readable");
        for (_, id, label, accelerator) in MENU {
            let label = label.trim_end_matches('…');
            assert!(
                registry.contains(&format!("{{ id: '{id}', label: '{label}")),
                "{id} ({label}, {accelerator}) is not in shortcuts.ts"
            );
        }
    }
}
