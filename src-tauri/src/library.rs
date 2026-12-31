//! The note library: which folders the app may touch, and the commands that
//! touch them.
//!
//! The webview shows documents that other people wrote. If one of them ever
//! ran a script, that script could call every command. So the webview never
//! decides where a command works: the allowed folders live here, and only
//! three things add one: the system folder picker, the remembered folder at
//! start, and a file that the user opened with OneMark.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use onemark_index::NoteIndex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::folder_tree::{self, DirEntryDto, TreeEntryDto, TreeKind};

/// The app-data file that remembers the library. The webview cannot write it.
pub const STATE_FILE: &str = "library.json";
/// Keep in step with `TEMP_SUFFIX` in `packages/storage/src/atomic.ts`.
const TEMP_SUFFIX: &str = ".onemark-tmp";
/// A bigger file is data, not a note. It still opens; it is not indexed.
const MAX_INDEXED_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Default)]
pub struct Library {
    access: Mutex<Access>,
    index: Mutex<NoteIndex>,
    /// The last exported file, or the folder of several.
    exported: Mutex<Option<PathBuf>>,
}

#[derive(Default)]
struct Access {
    folders: BTreeSet<PathBuf>,
    /// Single files, each opened from the system. Only the file itself (and
    /// the temporary file of its atomic save) is reachable.
    files: BTreeSet<PathBuf>,
}

impl Access {
    fn allows(&self, root: &str, rel_path: &str) -> bool {
        let root = Path::new(root);
        if self.folders.contains(root) {
            return true;
        }
        let name = rel_path.strip_suffix(TEMP_SUFFIX).unwrap_or(rel_path);
        !name.is_empty() && self.files.contains(&root.join(name))
    }
}

impl Library {
    fn check(&self, root: &str, rel_paths: &[&str]) -> Result<(), String> {
        let access = self.access.lock().map_err(|e| e.to_string())?;
        match rel_paths.iter().all(|path| access.allows(root, path)) {
            true => Ok(()),
            false => Err("this folder is not open in OneMark".to_string()),
        }
    }

    fn allow_folder(&self, folder: &Path) {
        if let Ok(mut access) = self.access.lock() {
            access.folders.insert(folder.to_path_buf());
        }
    }

    #[cfg(any(desktop, test))]
    fn allow_file(&self, file: &Path) {
        if let Ok(mut access) = self.access.lock() {
            access.files.insert(file.to_path_buf());
        }
    }

    /// The single file opened under `root`, when `root` is not a library.
    fn single_file(&self, root: &str) -> Option<PathBuf> {
        let access = self.access.lock().ok()?;
        if access.folders.contains(Path::new(root)) {
            return None;
        }
        access
            .files
            .iter()
            .find(|f| f.parent() == Some(Path::new(root)))
            .cloned()
    }
}

/// What the app remembers between launches: folders, most recent first.
#[derive(Default, Serialize, Deserialize)]
struct Remembered {
    folders: Vec<String>,
}

fn load_remembered(app: &AppHandle) -> Remembered {
    crate::appdata::read(app, STATE_FILE)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

/// Opens `folder` as the library: allows it, watches it and remembers it.
fn open_library(app: &AppHandle, folder: &Path) -> Result<String, String> {
    use tauri_plugin_fs::FsExt;
    let folder = std::fs::canonicalize(folder).map_err(|e| format!("cannot open folder: {e}"))?;
    let path = folder.to_string_lossy().into_owned();
    app.state::<Library>().allow_folder(&folder);
    // The fs plugin only watches; its scope must hold the folder too.
    app.fs_scope()
        .allow_directory(&folder, true)
        .map_err(|e| format!("cannot watch folder: {e}"))?;
    let mut remembered = load_remembered(app);
    remembered.folders.retain(|f| *f != path);
    remembered.folders.insert(0, path.clone());
    remembered.folders.truncate(10);
    let json = serde_json::to_string(&remembered).map_err(|e| e.to_string())?;
    crate::appdata::write(app, STATE_FILE, &json)?;
    Ok(path)
}

/// What a window shows when it starts.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Launch {
    root: Option<String>,
    /// Set in a window that shows one file from outside the library.
    file: Option<String>,
    can_pick_folder: bool,
    recent_folders: Vec<String>,
}

#[tauri::command(async)]
pub fn library_launch(app: AppHandle, window: WebviewWindow) -> Result<Launch, String> {
    let part = |name: &str| {
        window.url().ok().and_then(|url| {
            url.query_pairs()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.into_owned())
        })
    };
    let remembered = load_remembered(&app);
    let mut launch = Launch {
        root: None,
        file: None,
        can_pick_folder: cfg!(desktop),
        recent_folders: remembered.folders.clone(),
    };
    if let Some(path) = part("file").map(PathBuf::from) {
        // A note of an open library: its links and images need the library.
        if let Some((root, file)) = part("root").and_then(|root| note_in(&root, &path)) {
            launch.root = Some(root);
            launch.file = Some(file);
            return Ok(launch);
        }
        // The window URL is only a name: the file must have been opened by
        // the system before (`open_paths`), or every command refuses it.
        launch.root = path.parent().map(|p| p.to_string_lossy().into_owned());
        launch.file = path.file_name().map(|n| n.to_string_lossy().into_owned());
        return Ok(launch);
    }
    #[cfg(mobile)]
    {
        let documents = app.path().document_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&documents).map_err(|e| e.to_string())?;
        launch.root = Some(open_library(&app, &documents)?);
    }
    #[cfg(desktop)]
    {
        let folder = folder_tree::harness_config_from_env()
            .and_then(|config| config.folder)
            .or_else(|| remembered.folders.first().cloned());
        // A folder that is gone (an unplugged drive) is not an error.
        launch.root = folder.and_then(|f| open_library(&app, Path::new(&f)).ok());
    }
    Ok(launch)
}

/// Shows the system folder picker. `None` when the user cancels.
#[tauri::command(async)]
pub fn library_pick(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let picked = app
            .dialog()
            .file()
            .set_title("Open a folder")
            .blocking_pick_folder();
        let Some(folder) = picked.and_then(|p| p.into_path().ok()) else {
            return Ok(None);
        };
        open_library(&app, &folder).map(Some)
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Ok(None)
    }
}

/// Makes the folder `OneMark` in the documents of the user, and opens it: the
/// first note needs a place. A folder that is there already stays as it is.
#[tauri::command(async)]
pub fn library_begin(app: AppHandle) -> Result<String, String> {
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    let folder = documents.join("OneMark");
    std::fs::create_dir_all(&folder).map_err(|e| format!("cannot create the folder: {e}"))?;
    open_library(&app, &folder)
}

/// Shows the system file picker and opens what the user picks, each note in its
/// own window. Nothing is copied.
#[tauri::command(async)]
pub fn library_open_files(app: AppHandle) {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let picked = app
            .dialog()
            .file()
            .set_title("Open Markdown files")
            .add_filter("Markdown", &["md", "markdown"])
            .blocking_pick_files();
        let paths = picked.unwrap_or_default().into_iter();
        open_paths(&app, paths.filter_map(|p| p.into_path().ok()));
    }
    #[cfg(mobile)]
    let _ = app;
}

/// Opens a folder that the user picked before. Any other path is refused.
#[tauri::command(async)]
pub fn library_reopen(app: AppHandle, folder: String) -> Result<String, String> {
    if !load_remembered(&app).folders.contains(&folder) {
        return Err("this folder was never opened in OneMark".to_string());
    }
    open_library(&app, Path::new(&folder))
}

// --- The index ----------------------------------------------------------

fn is_note(path: &str) -> bool {
    let path = path.to_lowercase();
    path.ends_with(".md") || path.ends_with(".markdown")
}

/// Reads one note into the index. A file that is not UTF-8 stays in the list
/// by its name, and says why it does not open. Gone from the list, it would
/// look lost.
fn read_note(index: &mut NoteIndex, root: &str, path: &str, modified_at: u64) {
    let source = std::fs::read_to_string(Path::new(root).join(path)).unwrap_or_default();
    index.upsert(path, &source, modified_at);
}

/// Brings the index up to date with the folder. Only changed files are read.
/// Returns the listing, so that the page does not walk the folder again.
#[tauri::command(async)]
pub fn library_index_folder(
    library: State<'_, Library>,
    root: String,
) -> Result<Vec<TreeEntryDto>, String> {
    let entries = library_list_tree(library.clone(), root.clone())?;
    let listing: Vec<(String, u64)> = entries
        .iter()
        .filter(|e| e.kind == TreeKind::File && e.size <= MAX_INDEXED_BYTES && is_note(&e.path))
        .map(|e| (e.path.clone(), e.modified_at_ms))
        .collect();
    let mut index = library.index.lock().map_err(|e| e.to_string())?;
    let times: std::collections::BTreeMap<_, _> = listing.iter().cloned().collect();
    for path in index.sync(&listing) {
        read_note(&mut index, &root, &path, times[&path]);
    }
    Ok(entries)
}

/// Reads these notes only: after a save, or when the watcher names them.
/// Returns the ones that are there; the others are gone.
#[tauri::command(async)]
pub fn library_index_files(
    library: State<'_, Library>,
    root: String,
    paths: Vec<String>,
) -> Result<Vec<TreeEntryDto>, String> {
    let paths: Vec<&str> = paths.iter().map(String::as_str).collect();
    library.check(&root, &paths)?;
    let mut index = library.index.lock().map_err(|e| e.to_string())?;
    let mut found = Vec::new();
    for path in paths.into_iter().filter(|path| is_note(path)) {
        let row = folder_tree::file_row(&root, path);
        match &row {
            Some(row) if row.size > MAX_INDEXED_BYTES => index.remove(path),
            Some(row) if index.is_current(path, row.modified_at_ms) => {}
            Some(row) => read_note(&mut index, &root, path, row.modified_at_ms),
            None => index.remove(path),
        }
        found.extend(row);
    }
    Ok(found)
}

/// One index request (see `onemark_index::handle`).
#[tauri::command(async)]
pub fn library_index(library: State<'_, Library>, request: String) -> Result<String, String> {
    let mut index = library.index.lock().map_err(|e| e.to_string())?;
    onemark_index::handle(&mut index, &request)
}

// --- Files --------------------------------------------------------------
// Every command checks the folder here, then `folder_tree` checks the path.

#[tauri::command(async)]
pub fn library_list_tree(
    library: State<'_, Library>,
    root: String,
) -> Result<Vec<TreeEntryDto>, String> {
    if let Some(file) = library.single_file(&root) {
        let name = file
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let (size, modified_at_ms) = folder_tree::stat_path(&root, &name)?;
        return Ok(vec![TreeEntryDto {
            path: name.clone(),
            name,
            kind: TreeKind::File,
            size,
            modified_at_ms,
        }]);
    }
    library.check(&root, &[""])?;
    folder_tree::list_tree(&root)
}

#[tauri::command(async)]
pub fn library_list_dir(
    library: State<'_, Library>,
    root: String,
    rel_path: String,
) -> Result<Vec<DirEntryDto>, String> {
    if let Some(file) = library.single_file(&root) {
        let name = file
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        return Ok(vec![DirEntryDto {
            name,
            kind: TreeKind::File,
        }]);
    }
    library.check(&root, &[&rel_path])?;
    folder_tree::list_dir(&root, &rel_path)
}

macro_rules! file_commands {
    ($($(#[$doc:meta])* $name:ident($($arg:ident),+ $(; $extra:ident)?) -> $out:ty = $call:path;)+) => {$(
        $(#[$doc])*
        #[tauri::command(async)]
        pub fn $name(
            library: State<'_, Library>,
            root: String,
            $($arg: String,)+
            $($extra: String,)?
        ) -> Result<$out, String> {
            library.check(&root, &[$(&$arg),+])?;
            $call(&root, $(&$arg,)+ $(&$extra)?)
        }
    )+};
}

file_commands! {
    library_verify(rel_path) -> String = folder_tree::verify_tree_path;
    library_read(rel_path) -> String = folder_tree::read_text_file;
    library_write(rel_path; contents) -> () = folder_tree::write_text_file;
    library_exists(rel_path) -> bool = folder_tree::path_exists;
    library_stat(rel_path) -> (u64, u64) = folder_tree::stat_path;
    library_make_dir(rel_path) -> () = folder_tree::make_dir;
    library_rename(from, to) -> () = folder_tree::rename_path;
    library_replace(from, to) -> () = folder_tree::rename_path_replace;
    library_copy_file(from, to) -> () = folder_tree::copy_file;
    library_copy_dir(from, to) -> () = folder_tree::copy_dir;
    library_remove(rel_path) -> () = folder_tree::remove_path;
    library_trash(rel_path) -> () = folder_tree::trash_path;
}

/// Reads an image next to a note as a `data:` URL.
#[tauri::command(async)]
pub fn library_read_image(
    library: State<'_, Library>,
    root: String,
    rel_path: String,
) -> Result<String, String> {
    library.check(&root, &[&rel_path])?;
    folder_tree::read_image(&root, &rel_path)
}

/// Writes a pasted image.
#[tauri::command(async)]
pub fn library_write_image(
    library: State<'_, Library>,
    root: String,
    rel_path: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    library.check(&root, &[&rel_path])?;
    folder_tree::write_image(&root, &rel_path, &bytes)
}

// --- Export --------------------------------------------------------------

#[derive(Deserialize)]
pub struct ExportFile {
    name: String,
    /// The content in base64: a book or a picture is not text.
    data: String,
}

impl ExportFile {
    fn bytes(&self) -> Result<Vec<u8>, String> {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD
            .decode(&self.data)
            .map_err(|_| "the exported file is damaged".to_string())
    }

    /// The name in two parts, without the dot.
    #[cfg(any(desktop, target_os = "android", test))]
    fn parts(&self) -> (&str, &str) {
        self.name.rsplit_once('.').unwrap_or((&self.name, ""))
    }
}

/// The kinds of file that a note can become. A phone gets many notes as one
/// `zip`, because its dialog saves one file.
const EXPORT_KINDS: [&str; 5] = ["html", "docx", "epub", "jpg", "zip"];

/// Saves files where the user says: one with the save dialog, more of them
/// into a folder. Returns the place, or `None` when the user cancels. A phone
/// does not name the place, so it returns an empty text. The
/// webview gives names only, so it cannot choose where a file goes.
#[tauri::command(async)]
pub fn library_export(app: AppHandle, files: Vec<ExportFile>) -> Result<Option<String>, String> {
    if !files.iter().all(|file| is_export_name(&file.name)) {
        return Err("this is not a name for an exported file".to_string());
    }
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let dialog = app.dialog().file().set_title("Export");
        let place = if let [file] = files.as_slice() {
            let picked = dialog
                .set_file_name(&file.name)
                .add_filter(file.parts().1.to_uppercase(), &[file.parts().1])
                .blocking_save_file();
            let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
                return Ok(None);
            };
            std::fs::write(&path, file.bytes()?).map_err(|e| e.to_string())?;
            path
        } else {
            let picked = dialog.blocking_pick_folder();
            let Some(folder) = picked.and_then(|p| p.into_path().ok()) else {
                return Ok(None);
            };
            export_into(&folder, &files)?;
            folder
        };
        // The user knows the name of the file, and not where it went.
        let folder = if files.len() == 1 {
            place.parent().unwrap_or(&place)
        } else {
            &place
        };
        let name = folder.file_name().unwrap_or(folder.as_os_str());
        let name = name.to_string_lossy().into_owned();
        if let Ok(mut last) = app.state::<Library>().exported.lock() {
            *last = Some(place);
        }
        Ok(Some(name))
    }
    #[cfg(mobile)]
    {
        let [file] = files.as_slice() else {
            return Err("this device saves one file at a time".to_string());
        };
        let is_saved = save_on_phone(&app, file)?;
        Ok(is_saved.then(String::new))
    }
}

/// Shows the last exported file in the file manager of the system. The page
/// cannot name a path here.
#[tauri::command(async)]
pub fn library_show_export(app: AppHandle, library: State<'_, Library>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let place = library.exported.lock().map_err(|e| e.to_string())?.clone();
    let Some(place) = place else {
        return Ok(());
    };
    app.opener()
        .reveal_item_in_dir(place)
        .map_err(|e| e.to_string())
}

/// Android makes an empty file where the user says, and gives an address that
/// only its own interface can open. Returns `false` when the user cancels.
#[cfg(target_os = "android")]
fn save_on_phone(app: &AppHandle, file: &ExportFile) -> Result<bool, String> {
    use std::io::Write;
    use tauri_plugin_dialog::DialogExt;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let bytes = file.bytes()?;
    let kind = file.parts().1;
    let picked = app
        .dialog()
        .file()
        .set_file_name(&file.name)
        .add_filter(kind.to_uppercase(), &[kind])
        .blocking_save_file();
    let Some(place) = picked else {
        return Ok(false);
    };
    let mut options = OpenOptions::new();
    options.write(true).truncate(true);
    app.fs()
        .open(place, options)
        .and_then(|mut page| page.write_all(&bytes))
        .map_err(|e| e.to_string())?;
    Ok(true)
}

/// iOS copies a file that exists to the place that the user picks. The plugin
/// takes it from the documents folder, and makes an empty one only when there
/// is none. So the full file waits there, in a hidden folder. Returns `false`
/// when the user cancels.
#[cfg(target_os = "ios")]
fn save_on_phone(app: &AppHandle, file: &ExportFile) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    const WAITING: &str = ".onemark-export";
    let bytes = file.bytes()?;
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    let folder = documents.join(WAITING);
    // An app that stopped in the dialog left its file here.
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    std::fs::write(folder.join(&file.name), bytes).map_err(|e| e.to_string())?;
    let picked = app
        .dialog()
        .file()
        .set_file_name(format!("{WAITING}/{}", file.name))
        .blocking_save_file();
    let _ = std::fs::remove_dir_all(&folder);
    // The plugin gives the same answer for "cancelled" and for its own errors.
    eprintln!(
        "OneMark: the save dialog closed, saved: {}",
        picked.is_some()
    );
    Ok(picked.is_some())
}

/// A plain file name that ends in a kind that OneMark exports.
fn is_export_name(name: &str) -> bool {
    let is_plain = !name.contains(['/', '\\', ':', '\0']) && !name.starts_with('.');
    is_plain
        && name
            .rsplit_once('.')
            .is_some_and(|(stem, kind)| !stem.is_empty() && EXPORT_KINDS.contains(&kind))
}

/// Writes every file. A file that is there already stays: the new one gets a
/// number.
#[cfg(any(desktop, test))]
fn export_into(folder: &Path, files: &[ExportFile]) -> Result<(), String> {
    use std::io::Write;
    for file in files {
        let (stem, kind) = file.parts();
        let bytes = file.bytes()?;
        let mut names = std::iter::once(file.name.clone())
            .chain((2..1000).map(|number| format!("{stem} {number}.{kind}")));
        // `create_new` never opens a file that exists, or a link.
        let mut page = loop {
            let name = names.next().ok_or("too many files with this name")?;
            match std::fs::File::create_new(folder.join(name)) {
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                opened => break opened.map_err(|e| e.to_string())?,
            }
        };
        page.write_all(&bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// --- Files from the system ----------------------------------------------

/// Shows files that the user opened with OneMark. A file of the library
/// opens in the main window; any other file gets its own window.
#[cfg(desktop)]
pub fn open_paths(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    use tauri::Emitter;
    for path in paths {
        let Ok(path) = std::fs::canonicalize(&path) else {
            continue;
        };
        let is_note = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"));
        if !path.is_file() || !is_note {
            continue;
        }
        let library = app.state::<Library>();
        let inside = library.access.lock().ok().and_then(|access| {
            access
                .folders
                .iter()
                .find_map(|root| path.strip_prefix(root).ok().map(PathBuf::from))
        });
        if let (Some(rel), Some(main)) = (inside, app.get_webview_window("main")) {
            let _ = main.emit(
                "onemark://open-note",
                rel.to_string_lossy().replace('\\', "/"),
            );
            let _ = main.set_focus();
            continue;
        }
        library.allow_file(&path);
        if let Err(error) = open_note_window(app, &path, None) {
            eprintln!("{error}");
        }
    }
}

/// One window for one note. A note that has a window already gets the focus.
#[cfg(desktop)]
fn open_note_window(app: &AppHandle, path: &Path, root: Option<&str>) -> Result<(), String> {
    let label = format!("file-{:x}", hash(path));
    if let Some(open) = app.get_webview_window(&label) {
        return open.set_focus().map_err(|e| e.to_string());
    }
    let title = path.file_name().unwrap_or_default().to_string_lossy();
    let mut address = format!("index.html?file={}", url_encode(&path.to_string_lossy()));
    if let Some(root) = root {
        address.push_str(&format!("&root={}", url_encode(root)));
    }
    tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App(address.into()))
        .title(title)
        .inner_size(860.0, 900.0)
        .min_inner_size(360.0, 400.0)
        // The page takes dropped files itself.
        .disable_drag_drop_handler()
        .build()
        .map(|_| ())
        .map_err(|e| format!("cannot open a window for {}: {e}", path.display()))
}

/// Opens a note of an open library in its own window.
#[tauri::command(async)]
pub fn library_open_window(
    app: AppHandle,
    library: State<'_, Library>,
    root: String,
    rel_path: String,
) -> Result<(), String> {
    library.check(&root, &[&rel_path])?;
    let path = PathBuf::from(folder_tree::verify_tree_path(&root, &rel_path)?);
    if !path.is_file() {
        return Err("this note does not exist".to_string());
    }
    #[cfg(desktop)]
    return open_note_window(&app, &path, Some(&root));
    #[cfg(mobile)]
    {
        let _ = app;
        Err("this device shows one window".to_string())
    }
}

/// The library and the path in it, as the page names them. Only a name: every
/// command checks again if this library is open.
fn note_in(root: &str, path: &Path) -> Option<(String, String)> {
    let inside = path.strip_prefix(root).ok()?;
    let name = inside.to_string_lossy().replace('\\', "/");
    (!name.is_empty()).then(|| (root.to_string(), name))
}

#[cfg(desktop)]
fn hash(path: &Path) -> u64 {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    hasher.finish()
}

#[cfg(desktop)]
fn url_encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'/' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::Library;
    use std::path::Path;

    #[test]
    fn refuses_a_folder_that_the_user_never_opened() {
        let library = Library::default();
        assert!(library.check("/", &["etc/passwd"]).is_err());
        library.allow_folder(Path::new("/notes"));
        assert!(library.check("/notes", &["a.md", "b/c.md"]).is_ok());
        assert!(library.check("/", &["notes/a.md"]).is_err());
        assert!(library.check("/notes/..", &["etc"]).is_err());
    }

    #[test]
    fn a_single_file_opens_only_itself() {
        let library = Library::default();
        library.allow_file(Path::new("/downloads/read.md"));
        assert!(library.check("/downloads", &["read.md"]).is_ok());
        assert!(library
            .check("/downloads", &["read.md.onemark-tmp", "read.md"])
            .is_ok());
        assert!(library.check("/downloads", &["other.md"]).is_err());
        assert!(library
            .check("/downloads", &["read.md", "other.md"])
            .is_err());
        assert!(library.check("/downloads", &[""]).is_err());
        assert_eq!(
            library.single_file("/downloads").as_deref(),
            Some(Path::new("/downloads/read.md"))
        );
    }

    #[cfg(desktop)]
    #[test]
    fn exports_pages_and_never_replaces_a_file() {
        let folder = std::env::temp_dir().join(format!("onemark-export-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("a.html"), "mine").unwrap();
        let page = |name: &str, text: &str| super::ExportFile {
            name: name.into(),
            data: base64::Engine::encode(&base64::engine::general_purpose::STANDARD, text),
        };
        let files = [
            page("a.html", "one"),
            page("a.html", "two"),
            page("b.html", "three"),
        ];
        super::export_into(&folder, &files).unwrap();
        let read = |name: &str| std::fs::read_to_string(folder.join(name)).unwrap();
        let found = ["a.html", "a 2.html", "a 3.html", "b.html"].map(read);
        std::fs::remove_dir_all(&folder).unwrap();
        assert_eq!(found, ["mine", "one", "two", "three"]);
    }

    #[test]
    fn exports_only_plain_page_names() {
        for name in ["Note.html", "ملاحظة.docx", "a.b.epub", "a.jpg", "Notes.zip"] {
            assert!(super::is_export_name(name), "{name}");
        }
        for name in [
            "",
            ".html",
            "a.sh",
            "a.html.app",
            "a.HTML/../b.html",
            "../a.html",
            "a\\b.html",
            "C:a.html",
            ".a.html",
        ] {
            assert!(!super::is_export_name(name), "{name}");
        }
    }

    #[test]
    fn a_window_for_a_note_keeps_the_library_around_it() {
        let note = super::note_in("/notes", Path::new("/notes/docs/Plan.md"));
        assert_eq!(note, Some(("/notes".into(), "docs/Plan.md".into())));
        assert_eq!(super::note_in("/notes", Path::new("/other/a.md")), None);
        assert_eq!(super::note_in("/notes", Path::new("/notes")), None);
    }

    #[test]
    fn encodes_a_path_for_the_window_url() {
        assert_eq!(super::url_encode("/a b/خ&.md"), "/a%20b/%D8%AE%26.md");
    }
}
