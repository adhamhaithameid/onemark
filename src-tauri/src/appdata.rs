//! App-data file access for the webview (onemark-o26).
//!
//! The desktop `WorkspaceStore` (and later the library journal) persists
//! small JSON documents in the Tauri app-data dir. The webview cannot reach
//! the file system directly, so two commands expose exactly two operations:
//! read and write a file **by name** inside app data.
//!
//! `name` must be a single safe path segment — the same escape rules as the
//! tree commands (no separators, no `.`/`..`, no NUL, no drive letter) — so
//! a hostile call cannot read or write outside app data. The file name is
//! chosen by the app, but it travels through IPC, so it is validated here
//! too (TM-005 discipline: names are external input).

use std::path::{Path, PathBuf};
use tauri::Manager;

/// Validates `name` and returns the app-data file path. A missing parent
/// directory is fine (write creates it); the name check is the boundary.
fn appdata_file(dir: &Path, name: &str) -> Result<PathBuf, String> {
    super::ensure_single_segment(name)?;
    Ok(dir.join(name))
}

/// Reads an app-data file; `None` when it does not exist (a fresh install).
pub(crate) fn read_appdata_file(dir: &Path, name: &str) -> Result<Option<String>, String> {
    let path = appdata_file(dir, name)?;
    match std::fs::read_to_string(&path) {
        Ok(contents) => Ok(Some(contents)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("cannot read {name}: {e}")),
    }
}

/// Writes an app-data file whole, creating the app-data dir when missing.
pub(crate) fn write_appdata_file(dir: &Path, name: &str, contents: &str) -> Result<(), String> {
    let path = appdata_file(dir, name)?;
    std::fs::create_dir_all(path.parent().unwrap_or(Path::new(".")))
        .map_err(|e| format!("cannot create the app-data dir: {e}"))?;
    // Write beside the file, then rename: a crash never leaves half a file.
    let temp = dir.join(format!("{name}.tmp"));
    std::fs::write(&temp, contents)
        .and_then(|()| std::fs::rename(&temp, &path))
        .map_err(|e| format!("cannot write {name}: {e}"))
}

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|e| format!("cannot resolve the app-data dir: {e}"))
}

pub(crate) fn read(app: &tauri::AppHandle, name: &str) -> Result<Option<String>, String> {
    read_appdata_file(&data_dir(app)?, name)
}

pub(crate) fn write(app: &tauri::AppHandle, name: &str, contents: &str) -> Result<(), String> {
    write_appdata_file(&data_dir(app)?, name, contents)
}

#[tauri::command(async)]
pub fn appdata_read(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    read(&app, &name)
}

#[tauri::command(async)]
pub fn appdata_write(app: tauri::AppHandle, name: String, contents: String) -> Result<(), String> {
    // The library file decides which folders the commands may touch, so the
    // webview must not write it. The check ignores case: APFS and NTFS do.
    if name.eq_ignore_ascii_case(crate::library::STATE_FILE) {
        return Err(format!("{name} is private to the shell"));
    }
    write(&app, &name, &contents)
}

#[cfg(test)]
mod tests {
    use super::{read_appdata_file, write_appdata_file};
    use std::fs;
    use std::path::PathBuf;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("onemark-o26-{}-{label}", std::process::id()));
        fs::create_dir_all(&dir).expect("temp dir must be creatable");
        dir
    }

    #[test]
    fn round_trips_a_document_and_answers_none_when_missing() {
        let dir = temp_dir("round-trip");
        assert_eq!(
            read_appdata_file(&dir, "workspaces.json").expect("read"),
            None
        );
        write_appdata_file(&dir, "workspaces.json", "{\"version\":1}").expect("write");
        assert_eq!(
            read_appdata_file(&dir, "workspaces.json").expect("read"),
            Some("{\"version\":1}".to_string())
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn creates_a_missing_app_data_dir_on_write() {
        let base = temp_dir("mkdir");
        let dir = base.join("AppData/OneMark"); // does not exist yet
        write_appdata_file(&dir, "workspaces.json", "{}").expect("write must create the dir");
        assert_eq!(
            read_appdata_file(&dir, "workspaces.json").expect("read"),
            Some("{}".to_string())
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn refuses_names_that_could_leave_app_data() {
        let dir = temp_dir("hostile");
        for name in [
            "",
            "..",
            "../escape.json",
            "a/b.json",
            "..\\escape.json",
            "C:o.json",
            "bad\0.json",
        ] {
            assert!(
                read_appdata_file(&dir, name).is_err(),
                "read must refuse {name:?}"
            );
            assert!(
                write_appdata_file(&dir, name, "x").is_err(),
                "write must refuse {name:?}"
            );
        }
        assert!(
            fs::read_dir(&dir).expect("dir").count() == 0,
            "nothing was written"
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
