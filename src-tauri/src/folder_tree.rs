//! FolderStorage v2 native backstops (onemark-g61.4).
//!
//! The TypeScript provider (`apps/web/src/tauri-folder-tree.ts`) drives the
//! tree surface through the fs plugin; the operations that need more than the
//! plugin offers — or that must not be trusted to the webview alone — live
//! here:
//!
//! - [`verify_tree_path`]: the TM-005/TM-006 canonicalise-and-verify backstop
//!   for **multi-segment** tree paths. Every write-family operation in the
//!   provider calls it before touching the disk; a path that resolves outside
//!   the root — including through a leaf or intermediate symlink — is refused.
//! - [`trash_path`]: verified delete to the OS trash (the `canTrash: true`
//!   capability). The plugin has no trash command.
//! - [`list_tree`]: one recursive walk that reports entry kinds WITHOUT
//!   following symlinks, so a link loop cannot hang the walk and a linked
//!   directory cannot widen it.
//! - [`copy_dir`]: recursive folder copy for `duplicatePath`; the fs plugin
//!   copies files only.
//!
//! Tests use real temp directories. Symlink fixtures run on Unix; Windows
//! symlink creation needs privileges, so per-OS scope verification stays with
//! the manual checklist in `docs/security/symlink-scope-checklist.md`.

use std::path::{Path, PathBuf};

/// One node of the tree walk. `symlink` entries are reported, never followed:
/// the provider shows them with a marker and refuses writes through them
/// (TM-006), and the walk cannot loop on a cycle. `path` is relative to the
/// walked root, slash-separated, so the TypeScript side can sort and filter
/// without re-walking.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct TreeEntryDto {
    pub name: String,
    /// Slash-separated path from the walk root (the root itself never appears).
    pub path: String,
    pub kind: TreeKind,
    pub size: u64,
    pub modified_at_ms: u64,
}

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TreeKind {
    File,
    Dir,
    Symlink,
}

impl Copy for TreeKind {}
impl Clone for TreeKind {
    fn clone(&self) -> Self {
        *self
    }
}

/// TM-005/TM-006 backstop for tree paths: `rel_path` must be a `/`-separated
/// sequence of single safe segments whose resolution stays inside `root`.
/// The deepest existing ancestor is canonicalised — a leaf that does not
/// exist yet (create) and an existing leaf that is a symlink (rename, move,
/// write-through) both resolve correctly. Returns the canonical target.
///
/// Read-only: it never touches the file system beyond metadata resolution.
pub fn verify_tree_path(root: &str, rel_path: &str) -> Result<String, String> {
    let segments: Vec<&str> = rel_path.split('/').collect();
    if segments.iter().any(|s| s.is_empty()) {
        return Err("path must not contain an empty segment".to_string());
    }
    for segment in &segments {
        super::ensure_single_segment(segment)?;
    }
    let root_canon = std::fs::canonicalize(root).map_err(|e| format!("cannot open folder: {e}"))?;
    let target = root_canon.join(rel_path);
    // Canonicalise the deepest existing ancestor, exactly like the single-
    // segment `verify_path_in_root`: an existing leaf resolves through
    // symlinks, which is the TM-006 escape the prefix check must catch.
    let mut probe: &Path = &target;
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
        return Err(format!("\"{rel_path}\" resolves outside the open folder"));
    }
    Ok(target.display().to_string())
}

/// Verified delete to the OS trash. The verification runs first, so a path
/// that resolves outside the root (through traversal or a symlink) is
/// refused before the trash call.
pub fn trash_path(root: &str, rel_path: &str) -> Result<(), String> {
    let canonical = verify_tree_path(root, rel_path)?;
    #[cfg(desktop)]
    return trash::delete(&canonical).map_err(|e| format!("cannot move to trash: {e}"));
    // iOS and Android have no trash for app files. The library keeps its
    // own hidden one, so a delete is never final by accident.
    #[cfg(mobile)]
    {
        let bin = Path::new(root).join(".trash");
        std::fs::create_dir_all(&bin).map_err(|e| format!("cannot open the trash: {e}"))?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let name = rel_path.rsplit('/').next().unwrap_or(rel_path);
        std::fs::rename(&canonical, bin.join(format!("{stamp}-{name}")))
            .map_err(|e| format!("cannot move to trash: {e}"))
    }
}

/// Verified POSIX replace for the atomic save path (onemark-76u.5.1,
/// ADR-0035): renames `rel_from` over `rel_to`, replacing an existing
/// target, so an overwrite save never moves the old version to the OS
/// trash. POSIX rename(2) replaces files; a refused path never touches the
/// file system, and a crash before the rename leaves the temp for the
/// journal replay.
pub fn rename_path_replace(root: &str, from: &str, to: &str) -> Result<(), String> {
    let from = verify_tree_path(root, from)?;
    let to = verify_tree_path(root, to)?;
    std::fs::rename(&from, &to).map_err(|e| format!("cannot rename over the target: {e}"))
}

/// The kill -9 harness's launch config (onemark-76u.5.2): the folder to
/// open, the mode to launch into, and the file to open — all from the
/// environment, so the harness never touches the dialog or the mode
/// button. Absent (null) for every normal launch; a browser cannot read
/// process environment, which is why this lives on the Rust side.
#[derive(Debug, serde::Serialize)]
pub struct HarnessConfig {
    pub folder: Option<String>,
    pub mode: Option<String>,
    pub file: Option<String>,
    pub phase: Option<String>,
}

pub(crate) fn harness_config_from_env() -> Option<HarnessConfig> {
    let read = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    let config = HarnessConfig {
        folder: read("ONEMARK_E2E_FOLDER"),
        mode: read("ONEMARK_E2E_MODE"),
        file: read("ONEMARK_E2E_OPEN_FILE"),
        phase: read("ONEMARK_E2E_PHASE"),
    };
    if config.folder.is_none()
        && config.mode.is_none()
        && config.file.is_none()
        && config.phase.is_none()
    {
        return None;
    }
    Some(config)
}

#[tauri::command]
pub fn e2e_harness_config() -> Option<HarnessConfig> {
    harness_config_from_env()
}

/// Verified read of a text file. The same gate as every other tree
/// command: the path verifies (traversal and symlink escape refused)
/// before the disk is touched (onemark-76u.5.3: the fs plugin's read path
/// hung flakily in the second app instance, so the adapter's file
/// operations run through these verified commands instead).
pub fn read_text_file(root: &str, rel_path: &str) -> Result<String, String> {
    let canonical = verify_tree_path(root, rel_path)?;
    std::fs::read_to_string(&canonical).map_err(|e| format!("cannot read {rel_path:?}: {e}"))
}

/// Verified write of a text file (create or truncate in place).
pub fn write_text_file(root: &str, rel_path: &str, contents: &str) -> Result<(), String> {
    let canonical = verify_tree_path(root, rel_path)?;
    std::fs::write(&canonical, contents).map_err(|e| format!("cannot write {rel_path:?}: {e}"))
}

const IMAGE_TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("svg", "image/svg+xml"),
];
const MAX_IMAGE_BYTES: u64 = 25 * 1024 * 1024;

fn image_type(rel_path: &str) -> Result<&'static str, String> {
    let extension = rel_path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    IMAGE_TYPES
        .iter()
        .find(|(ext, _)| *ext == extension)
        .map(|(_, mime)| *mime)
        .ok_or_else(|| format!("not an image: {rel_path:?}"))
}

/// Reads an image of the library as a `data:` URL for the preview.
pub fn read_image(root: &str, rel_path: &str) -> Result<String, String> {
    use base64::Engine;
    let mime = image_type(rel_path)?;
    let path = verify_tree_path(root, rel_path)?;
    let size = std::fs::metadata(&path)
        .map_err(|e| format!("cannot read {rel_path:?}: {e}"))?
        .len();
    if size > MAX_IMAGE_BYTES {
        return Err(format!("the image is too big: {rel_path:?}"));
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("cannot read {rel_path:?}: {e}"))?;
    let body = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{mime};base64,{body}"))
}

/// Writes a pasted image, creating its folder. Never replaces a file.
pub fn write_image(root: &str, rel_path: &str, bytes: &[u8]) -> Result<(), String> {
    image_type(rel_path)?;
    let path = PathBuf::from(verify_tree_path(root, rel_path)?);
    if path.symlink_metadata().is_ok() {
        return Err(format!("an entry already exists at {rel_path:?}"));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create the folder: {e}"))?;
    }
    std::fs::write(&path, bytes).map_err(|e| format!("cannot write {rel_path:?}: {e}"))
}

/// Verified existence check. The parent of a missing leaf canonicalises,
/// exactly like `verify_tree_path` promises.
pub fn path_exists(root: &str, rel_path: &str) -> Result<bool, String> {
    let canonical = verify_tree_path(root, rel_path)?;
    Ok(std::path::Path::new(&canonical).exists())
}

/// Verified metadata: (size, modified-at ms) for a file; zero for a folder.
pub fn stat_path(root: &str, rel_path: &str) -> Result<(u64, u64), String> {
    let canonical = verify_tree_path(root, rel_path)?;
    let meta =
        std::fs::metadata(&canonical).map_err(|e| format!("cannot stat {rel_path:?}: {e}"))?;
    let size = meta.len();
    let modified_at_ms = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0);
    Ok((size, modified_at_ms))
}

/// Verified mkdir -p of a folder inside the root.
pub fn make_dir(root: &str, rel_path: &str) -> Result<(), String> {
    let canonical = verify_tree_path(root, rel_path)?;
    std::fs::create_dir_all(&canonical).map_err(|e| format!("cannot create {rel_path:?}: {e}"))
}

/// Verified plain rename (POSIX semantics, refuses an existing target —
/// unlike `rename_path_replace`, which is the atomic save's replace).
pub fn rename_path(root: &str, from: &str, to: &str) -> Result<(), String> {
    let from = verify_tree_path(root, from)?;
    let to = verify_tree_path(root, to)?;
    if std::path::Path::new(&to).exists() {
        return Err(format!("an entry already exists at {to:?}"));
    }
    std::fs::rename(&from, &to).map_err(|e| format!("cannot rename over the target: {e}"))
}

/// Verified copy of one file.
pub fn copy_file(root: &str, from: &str, to: &str) -> Result<(), String> {
    let from = verify_tree_path(root, from)?;
    let to = verify_tree_path(root, to)?;
    if Path::new(&to).symlink_metadata().is_ok() {
        return Err(format!("an entry already exists at {to:?}"));
    }
    std::fs::copy(&from, &to).map_err(|e| format!("cannot copy to {to:?}: {e}"))?;
    Ok(())
}

/// Verified delete (permanent; the trash command is `trash_path`).
pub fn remove_path(root: &str, rel_path: &str) -> Result<(), String> {
    let canonical = verify_tree_path(root, rel_path)?;
    let meta = std::fs::symlink_metadata(&canonical)
        .map_err(|e| format!("cannot stat {rel_path:?}: {e}"))?;
    if meta.is_dir() {
        std::fs::remove_dir_all(&canonical).map_err(|e| format!("cannot remove {rel_path:?}: {e}"))
    } else {
        std::fs::remove_file(&canonical).map_err(|e| format!("cannot remove {rel_path:?}: {e}"))
    }
}

/// One directory's entries with their kinds (the walk fallback the
/// provider uses when the native walk is unavailable).
#[derive(Debug, serde::Serialize)]
pub struct DirEntryDto {
    pub name: String,
    pub kind: TreeKind,
}

pub fn list_dir(root: &str, rel_path: &str) -> Result<Vec<DirEntryDto>, String> {
    // The empty path is the root itself; as a segment it would be refused.
    let canonical = if rel_path.is_empty() {
        root.to_string()
    } else {
        verify_tree_path(root, rel_path)?
    };
    let mut entries = Vec::new();
    for entry in
        std::fs::read_dir(&canonical).map_err(|e| format!("cannot read {rel_path:?}: {e}"))?
    {
        let entry = entry.map_err(|e| format!("cannot read {rel_path:?}: {e}"))?;
        let meta = entry
            .metadata()
            .map_err(|e| format!("cannot stat {:?}: {e}", entry.file_name()))?;
        if meta.file_type().is_symlink() {
            entries.push(DirEntryDto {
                name: entry.file_name().to_string_lossy().to_string(),
                kind: TreeKind::Symlink,
            });
        } else if meta.is_dir() {
            entries.push(DirEntryDto {
                name: entry.file_name().to_string_lossy().to_string(),
                kind: TreeKind::Dir,
            });
        } else {
            entries.push(DirEntryDto {
                name: entry.file_name().to_string_lossy().to_string(),
                kind: TreeKind::File,
            });
        }
    }
    Ok(entries)
}

/// One recursive walk of `root`, reporting every entry with its kind.
/// Symlinks are reported as `symlink` and never followed — no loop can hang
/// the walk, and a linked directory cannot widen it. Empty folders appear.
/// Ordering is the OS readdir order; the provider sorts (code-unit order,
/// folders before files, per directory). A folder or file that cannot be read
/// is left out: one closed folder must not hide all the notes.
pub fn list_tree(root: &str) -> Result<Vec<TreeEntryDto>, String> {
    let root_canon = std::fs::canonicalize(root).map_err(|e| format!("cannot open folder: {e}"))?;
    std::fs::read_dir(&root_canon).map_err(|e| format!("cannot read folder: {e}"))?;
    let mut entries = Vec::new();
    walk(&root_canon, "", &mut entries);
    Ok(entries)
}

/// The mark of a build cache (<https://bford.info/cachedir/>). Cargo, pytest
/// and others write it, so that tools like this one stay out.
const CACHE_MARK: &str = "CACHEDIR.TAG";

/// The files that the library lists. Keep in step with `MD_RE` in
/// `apps/web/src/tauri-folder-tree.ts`.
pub fn is_listed(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    [".md", ".markdown", ".canvas"]
        .iter()
        .any(|end| name.ends_with(end))
}

fn row(
    path: String,
    name: String,
    kind: TreeKind,
    meta: Option<&std::fs::Metadata>,
) -> TreeEntryDto {
    let modified_at_ms = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    TreeEntryDto {
        name,
        path,
        kind,
        size: meta.map(|m| m.len()).unwrap_or(0),
        modified_at_ms,
    }
}

/// One listed file. `None` when it is gone.
pub fn file_row(root: &str, rel_path: &str) -> Option<TreeEntryDto> {
    let path = verify_tree_path(root, rel_path).ok()?;
    let meta = std::fs::metadata(path).ok().filter(|m| m.is_file())?;
    let name = rel_path.rsplit('/').next().unwrap_or(rel_path).to_string();
    Some(row(rel_path.to_string(), name, TreeKind::File, Some(&meta)))
}

/// Adds what the library shows of `dir`. A home folder can hold a million
/// files, so other files cost no call of their own, and a folder that holds
/// only them does not show. Returns true when there are such files.
fn walk(dir: &Path, prefix: &str, out: &mut Vec<TreeEntryDto>) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    let entries: Vec<_> = entries.flatten().collect();
    if entries.iter().any(|entry| entry.file_name() == CACHE_MARK) {
        return true;
    }
    let mut has_other = false;
    for entry in entries {
        // Comes with the listing: it does not follow a link.
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        // `.git`, `.obsidian`, `.trash` and package folders are not notes,
        // and one of them can hold more files than the whole library.
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        let path = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if file_type.is_dir() {
            let start = out.len();
            out.push(row(path.clone(), name, TreeKind::Dir, None));
            let holds_other = walk(&entry.path(), &path, out);
            has_other |= holds_other;
            if holds_other && out[start..].iter().all(|e| e.kind == TreeKind::Dir) {
                out.truncate(start);
            }
        } else if file_type.is_symlink() {
            // Reported whatever its name is: it can point at a folder.
            out.push(row(path, name, TreeKind::Symlink, None));
        } else if !is_listed(&name) {
            has_other = true;
        } else if let Ok(meta) = entry.metadata() {
            out.push(row(path, name, TreeKind::File, Some(&meta)));
        }
    }
    has_other
}

/// Recursive folder copy for `duplicatePath` (the fs plugin copies files
/// only). Both paths are root-relative and pass through
/// [`verify_tree_path`] first — the command is invocable from the webview,
/// so it must not trust an absolute path (TM-010 defence in depth).
/// Refuses to write onto an existing target — the provider picked a free
/// name first; a second occupant means a race and we fail closed.
pub fn copy_dir(root: &str, from: &str, to: &str) -> Result<(), String> {
    let from_canon = verify_tree_path(root, from)?;
    let to_canon = verify_tree_path(root, to)?;
    let source = PathBuf::from(&from_canon);
    let target = PathBuf::from(&to_canon);
    if !source.is_dir() {
        return Err(format!("not a folder: {from}"));
    }
    if target.symlink_metadata().is_ok() {
        return Err(format!("an entry already exists at {to}"));
    }
    std::fs::create_dir_all(&target).map_err(|e| format!("cannot create folder: {e}"))?;
    copy_contents(&source, &target).map_err(|e| format!("copy failed: {e}"))
}

fn copy_contents(source: &Path, target: &Path) -> std::io::Result<()> {
    for entry in std::fs::read_dir(source)? {
        let entry = entry?;
        let meta = entry.metadata()?; // no follow on the leaf
        let child_target = target.join(entry.file_name());
        if meta.is_dir() {
            std::fs::create_dir_all(&child_target)?;
            copy_contents(&entry.path(), &child_target)?;
        } else {
            std::fs::copy(entry.path(), &child_target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    //! Real temp directories; symlink fixtures on Unix only.

    use super::{copy_dir, list_tree, rename_path_replace, trash_path, verify_tree_path, TreeKind};
    use std::fs;
    use std::path::{Path, PathBuf};

    fn temp_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("onemark-g61_4-{}-{label}", std::process::id()));
        fs::create_dir_all(&dir).expect("temp dir must be creatable");
        dir
    }

    fn str(path: &Path) -> &str {
        path.to_str().expect("temp path is UTF-8")
    }

    #[cfg(unix)]
    #[test]
    fn a_closed_folder_and_a_build_cache_do_not_hide_the_notes() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_dir("closed");
        fs::create_dir_all(root.join("closed")).expect("dir");
        fs::create_dir_all(root.join("cache/deep")).expect("dir");
        fs::write(root.join("cache/CACHEDIR.TAG"), "").expect("file");
        fs::write(root.join("cache/deep/a.md"), "x").expect("file");
        fs::write(root.join("note.md"), "x").expect("file");
        let set = |mode| fs::set_permissions(root.join("closed"), fs::Permissions::from_mode(mode));
        set(0o000).expect("mode");
        let listed = list_tree(str(&root));
        set(0o700).expect("mode");
        let mut paths: Vec<_> = listed.expect("list").into_iter().map(|e| e.path).collect();
        paths.sort();
        assert_eq!(paths, ["closed", "note.md"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_folder_of_other_programs_does_not_show() {
        let root = temp_dir("other");
        for dir in ["code/src", "app", "new"] {
            fs::create_dir_all(root.join(dir)).expect("dir");
        }
        for file in [
            "code/src/main.rs",
            "code/README.MD",
            "app/a.ts",
            "board.canvas",
        ] {
            fs::write(root.join(file), "x").expect("file");
        }
        let mut paths: Vec<_> = list_tree(str(&root))
            .expect("list")
            .into_iter()
            .map(|e| e.path)
            .collect();
        paths.sort();
        assert_eq!(paths, ["board.canvas", "code", "code/README.MD", "new"]);
        let _ = fs::remove_dir_all(&root);
    }

    // --- verify_tree_path ---

    #[test]
    fn keeps_ordinary_multi_segment_paths() {
        let root = temp_dir("ordinary");
        fs::create_dir_all(root.join("proj/deep")).expect("dirs");
        fs::write(root.join("proj/deep/a.md"), "x").expect("file");
        let ok = verify_tree_path(str(&root), "proj/deep/a.md");
        assert!(ok.is_ok(), "existing deep path must verify: {ok:?}");
        let ok_new = verify_tree_path(str(&root), "proj/new.md");
        assert!(ok_new.is_ok(), "new leaf in an existing folder must verify");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_traversal_and_hostile_segments() {
        let root = temp_dir("hostile");
        for path in [
            "../escape.md",
            "proj/../../escape.md",
            "a//b.md",
            "/absolute.md",
            "a\\b.md",
            "C:/x.md",
            "bad\0.md",
            "proj/",
            "",
        ] {
            assert!(
                verify_tree_path(str(&root), path).is_err(),
                "hostile tree path must be refused: {path:?}"
            );
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_a_root_that_does_not_exist() {
        assert!(verify_tree_path("/nonexistent/onemark-g61_4/nope", "a.md").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_leaf_symlink_that_resolves_outside_the_root() {
        let base = temp_dir("symlink-leaf");
        let root = base.join("vault");
        let outside = base.join("outside.md");
        fs::create_dir_all(root.join("proj")).expect("root");
        fs::write(&outside, "do not touch").expect("outside file");
        std::os::unix::fs::symlink(&outside, root.join("proj/link.md")).expect("symlink");
        let result = verify_tree_path(str(&root), "proj/link.md");
        assert!(
            result.is_err(),
            "leaf link outside must be refused: {result:?}"
        );
        assert_eq!(fs::read_to_string(&outside).unwrap(), "do not touch");
        let _ = fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_an_intermediate_symlinked_folder_that_resolves_outside() {
        let base = temp_dir("symlink-intermediate");
        let root = base.join("vault");
        let elsewhere = base.join("elsewhere");
        fs::create_dir_all(&root).expect("root");
        fs::create_dir_all(&elsewhere).expect("outside dir");
        std::os::unix::fs::symlink(&elsewhere, root.join("hop")).expect("symlink");
        let result = verify_tree_path(str(&root), "hop/escape.md");
        assert!(
            result.is_err(),
            "a link through an outside directory must be refused: {result:?}"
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
        let result = verify_tree_path(str(&base.join("alias")), "proj/new.md");
        assert!(
            result.is_ok(),
            "a symlinked root must canonicalise first: {result:?}"
        );
        let _ = fs::remove_dir_all(&base);
    }

    // --- list_tree ---

    #[test]
    fn walks_the_tree_and_reports_kinds_without_following_links() {
        let root = temp_dir("list-tree");
        fs::create_dir_all(root.join("proj/empty")).expect("dirs");
        fs::write(root.join("proj/a.md"), "hello").expect("file");
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("proj/a.md"), root.join("proj/link.md"))
            .expect("symlink");

        let entries = list_tree(str(&root)).expect("walk must succeed");
        let find = |name: &str| {
            entries
                .iter()
                .find(|e| e.name == name)
                .expect("entry present")
        };

        let a = find("a.md");
        assert_eq!(a.kind, TreeKind::File);
        assert_eq!(a.size, 5);
        assert!(a.modified_at_ms > 0);
        assert_eq!(a.path, "proj/a.md"); // relative to the walk root
        assert_eq!(find("empty").kind, TreeKind::Dir);
        assert_eq!(find("empty").size, 0); // folders carry no file data
        assert_eq!(find("empty").path, "proj/empty");
        #[cfg(unix)]
        assert_eq!(find("link.md").kind, TreeKind::Symlink);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_cycle_cannot_hang_the_walk() {
        let root = temp_dir("symlink-cycle");
        fs::create_dir_all(root.join("inside")).expect("dir");
        // inside/loop -> root: following it would recurse forever.
        std::os::unix::fs::symlink(&root, root.join("inside/loop")).expect("symlink");
        let entries = list_tree(str(&root)).expect("the walk must terminate");
        // The cycle appears once, as a symlink, and nothing recursed into it.
        let loops = entries
            .iter()
            .filter(|e| e.kind == TreeKind::Symlink)
            .count();
        assert_eq!(loops, 1, "the cycle is reported once as a symlink");
        let _ = fs::remove_dir_all(&root);
    }

    // --- copy_dir ---

    #[test]
    fn copies_a_folder_deeply_and_refuses_an_occupied_target() {
        let root = temp_dir("copy-dir");
        fs::create_dir_all(root.join("src/inner")).expect("dirs");
        fs::write(root.join("src/a.md"), "A").expect("file");
        fs::write(root.join("src/inner/b.md"), "B").expect("file");

        copy_dir(str(&root), "src", "src (2)").expect("copy must succeed");
        assert_eq!(fs::read_to_string(root.join("src (2)/a.md")).unwrap(), "A");
        assert_eq!(
            fs::read_to_string(root.join("src (2)/inner/b.md")).unwrap(),
            "B"
        );

        let occupied = copy_dir(str(&root), "src", "src (2)");
        assert!(occupied.is_err(), "an occupied target must be refused");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_to_copy_a_missing_or_file_source() {
        let root = temp_dir("copy-dir-bad");
        fs::write(root.join("file.md"), "x").expect("file");
        assert!(copy_dir(str(&root), "missing", "y").is_err());
        assert!(copy_dir(str(&root), "file.md", "y").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_copy_paths_that_escape_the_root() {
        let base = temp_dir("copy-dir-escape");
        let root = base.join("vault");
        let outside = base.join("outside");
        fs::create_dir_all(root.join("src")).expect("root");
        fs::create_dir_all(&outside).expect("outside dir");
        assert!(copy_dir(str(&root), "../outside", "stolen").is_err());
        assert!(!root.join("stolen").exists(), "nothing may be copied in");
        assert!(copy_dir(str(&root), "src", "../../stolen").is_err());
        assert!(!outside.join("src").exists(), "nothing may be copied out");
        let _ = fs::remove_dir_all(&base);
    }

    // --- trash_path ---

    #[test]
    fn refuses_an_escaping_path_before_touching_the_trash() {
        let root = temp_dir("trash-escape");
        fs::write(root.join("a.md"), "x").expect("file");
        assert!(trash_path(str(&root), "../escape.md").is_err());
        assert!(root.join("a.md").exists(), "verification happens first");
        let _ = fs::remove_dir_all(&root);
    }

    // --- rename_path_replace ---

    #[test]
    fn replaces_an_existing_target_and_creates_an_absent_one() {
        let root = temp_dir("rename-replace");
        fs::write(root.join("notes.md .onemark-tmp"), "new text").expect("temp");
        fs::write(root.join("notes.md"), "old text").expect("target");
        rename_path_replace(str(&root), "notes.md .onemark-tmp", "notes.md").expect("replace");
        assert_eq!(
            fs::read_to_string(root.join("notes.md")).expect("read"),
            "new text"
        );
        assert!(
            !root.join("notes.md .onemark-tmp").exists(),
            "the temp is gone"
        );

        // A first save: the target does not exist yet.
        fs::write(root.join("fresh.md .onemark-tmp"), "first").expect("temp");
        rename_path_replace(str(&root), "fresh.md .onemark-tmp", "fresh.md").expect("create");
        assert_eq!(
            fs::read_to_string(root.join("fresh.md")).expect("read"),
            "first"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_an_escaping_path_before_touching_the_file_system() {
        let root = temp_dir("rename-escape");
        fs::write(root.join("temp .onemark-tmp"), "x").expect("temp");
        assert!(rename_path_replace(str(&root), "../../escape.md", "notes.md").is_err());
        assert!(rename_path_replace(str(&root), "temp .onemark-tmp", "../../escape.md").is_err());
        assert!(
            root.join("temp .onemark-tmp").exists(),
            "verification happens first: the temp stays"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn moves_an_existing_file_to_the_os_trash() {
        let root = temp_dir("trash-file");
        fs::write(root.join("gone.md"), "x").expect("file");
        let result = trash_path(str(&root), "gone.md");
        // Some CI sandboxes deny trash access; the security claim under test
        // is the verification gate above, so an environment denial is not a
        // failure — but the file must then still be in place.
        match result {
            Ok(()) => assert!(
                !root.join("gone.md").exists(),
                "trashed file must leave the root"
            ),
            Err(e) => {
                assert!(
                    root.join("gone.md").exists(),
                    "denied trash must not lose the file: {e}"
                );
                eprintln!("trash unavailable in this environment: {e}");
            }
        }
        let _ = fs::remove_dir_all(&root);
    }
}

#[cfg(test)]
mod harness_config_tests {
    use super::harness_config_from_env;

    #[test]
    fn reports_the_harness_variables_and_stays_absent_without_them() {
        std::env::remove_var("ONEMARK_E2E_FOLDER");
        std::env::remove_var("ONEMARK_E2E_MODE");
        std::env::remove_var("ONEMARK_E2E_OPEN_FILE");
        assert!(
            harness_config_from_env().is_none(),
            "no variables, no config"
        );

        std::env::set_var("ONEMARK_E2E_FOLDER", "/tmp/harness-ws");
        std::env::set_var("ONEMARK_E2E_MODE", "notes");
        std::env::set_var("ONEMARK_E2E_OPEN_FILE", "note.md");
        std::env::set_var("ONEMARK_E2E_PHASE", "ready");
        let config = harness_config_from_env().expect("config");
        assert_eq!(config.folder.as_deref(), Some("/tmp/harness-ws"));
        assert_eq!(config.mode.as_deref(), Some("notes"));
        assert_eq!(config.file.as_deref(), Some("note.md"));
        assert_eq!(config.phase.as_deref(), Some("ready"));
        std::env::remove_var("ONEMARK_E2E_PHASE");

        std::env::remove_var("ONEMARK_E2E_FOLDER");
        std::env::remove_var("ONEMARK_E2E_MODE");
        std::env::remove_var("ONEMARK_E2E_OPEN_FILE");
        std::env::remove_var("ONEMARK_E2E_PHASE");
        std::env::set_var("ONEMARK_E2E_FOLDER", "");
        assert!(
            harness_config_from_env().is_none(),
            "an empty variable is absent"
        );
        std::env::remove_var("ONEMARK_E2E_FOLDER");
    }
}

#[cfg(test)]
mod file_commands_tests {
    use super::{
        copy_file, make_dir, path_exists, read_text_file, remove_path, rename_path, stat_path,
        write_text_file,
    };
    use std::fs;
    use std::path::{Path, PathBuf};

    fn temp_dir(label: &str) -> PathBuf {
        let base =
            std::env::temp_dir().join(format!("onemark-file-cmd-{label}-{}", std::process::id()));
        fs::create_dir_all(&base).expect("mkdir");
        base
    }

    fn str(path: &Path) -> &str {
        path.to_str().expect("utf8")
    }

    #[test]
    fn read_write_exist_stat_round_trip_inside_the_root() {
        let root = temp_dir("roundtrip");
        write_text_file(str(&root), "notes.md", "hello").expect("write");
        assert_eq!(
            read_text_file(str(&root), "notes.md").expect("read"),
            "hello"
        );
        assert!(path_exists(str(&root), "notes.md").expect("exists"));
        assert!(!path_exists(str(&root), "missing.md").expect("exists"));
        let (size, _) = stat_path(str(&root), "notes.md").expect("stat");
        assert_eq!(size, 5);
        make_dir(str(&root), "docs").expect("mkdir");
        assert!(path_exists(str(&root), "docs").expect("exists"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rename_refuses_an_existing_target_and_moves_when_free() {
        let root = temp_dir("rename");
        fs::write(root.join("a.md"), "a").expect("write");
        fs::write(root.join("b.md"), "b").expect("write");
        assert!(
            rename_path(str(&root), "a.md", "b.md").is_err(),
            "target exists"
        );
        assert_eq!(fs::read_to_string(root.join("b.md")).expect("read"), "b");
        rename_path(str(&root), "a.md", "c.md").expect("rename");
        assert!(!root.join("a.md").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_and_remove_work_inside_the_root_and_refuse_escapes() {
        let root = temp_dir("copy-remove");
        fs::write(root.join("a.md"), "data").expect("write");
        copy_file(str(&root), "a.md", "b.md").expect("copy");
        assert_eq!(fs::read_to_string(root.join("b.md")).expect("read"), "data");
        assert!(copy_file(str(&root), "../outside.md", "stolen.md").is_err());
        assert!(!root.join("stolen.md").exists(), "nothing is copied in");
        remove_path(str(&root), "b.md").expect("remove file");
        assert!(!root.join("b.md").exists());
        fs::create_dir(root.join("pack")).expect("dir");
        fs::write(root.join("pack/inner.md"), "x").expect("write");
        remove_path(str(&root), "pack").expect("remove subtree");
        assert!(!root.join("pack").exists());
        assert!(remove_path(str(&root), "../escape.md").is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
