/**
 * The options the app passes to the Tauri folder picker (M2 task 2.3).
 *
 * The scope consequences are the security-relevant part (TM-006,
 * onemark-5bw.2): the dialog plugin adds every picked folder to the fs runtime
 * scope with `allow_directory(path, options.recursive)`. `recursive` defaults
 * to **false**, which allows the folder itself and its direct entries only
 * (patterns `<picked>` and `<picked>/*`); `true` would allow every descendant
 * (`<picked>/**`). This app therefore reads one folder level today — the
 * property is pinned by test/security-pins.test.ts. Notes-mode tree browsing
 * (PRD v2 §5) will need `recursive: true`; that change must update the pin and
 * the threat model row together.
 */
export const FOLDER_OPEN_OPTIONS = {
  directory: true,
  multiple: false,
  title: 'Open a folder',
} as const;
