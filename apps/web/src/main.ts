import '@onemark/design-tokens/css/tokens.css';
import './styles.css';
import './quick.css';
import './looks.css';

import { createSyntaxHighlighter } from '@onemark/renderer';

import { readAppLink, readPageLink } from './app-links.js';
import { createIdbFolderStore } from './folder-memory.js';
import { browserHost, shellHost } from './platform.js';
import type { StoredPlugin } from './plugins/plugin-files.js';
import { createAppShell, type AppShell, type Library } from './shell/app-shell.js';
import { commandFor, detectPlatform } from './shell/shortcuts.js';
import { applyTheme, onSystemThemeChange } from './theme.js';
import { startWorkerEngine } from './worker-engine.js';

/** True only inside the Tauri shell. */
const IN_TAURI = '__TAURI_INTERNALS__' in window;

/** Any page can link to the web app, so its text waits for the user to save it. */
function openPageLink(shell: AppShell): void {
  const link = readPageLink(location.search);
  if (!link) return;
  // A reload must not do it again.
  history.replaceState(null, '', location.pathname + location.hash);
  void shell.openLink(link, { save: false });
}

async function boot(): Promise<void> {
  // Before anything loads, so a dark system never flashes a white page.
  applyTheme(document, 'system', matchMedia('(prefers-color-scheme: dark)').matches);

  // Parse, render, highlight and the note index run in the worker. This
  // thread sanitises the result, which needs a complete DOM (ADR-0022).
  const engine = startWorkerEngine(() => new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' }));
  const host = await (IN_TAURI ? shellHost : browserHost)((request) => engine.index(request));

  const root = document.getElementById('app') as HTMLElement;
  let shell: AppShell;
  function mount(library: Library): AppShell {
    return createAppShell(root, {
      library,
      kv: host.kv,
      engine,
      renderHtml: (source, theme) => engine.renderUnsafeBlocks(source, theme),
      plugins: {
        // Inside the calls: some private windows have no `indexedDB` at all.
        store: {
          load: async () => createIdbFolderStore<StoredPlugin>(indexedDB, 'onemark-plugins').load(),
          save: async (plugins) => createIdbFolderStore<StoredPlugin>(indexedDB, 'onemark-plugins').save(plugins),
        },
        start: () => new Worker(new URL('./plugins/plugin.worker.ts', import.meta.url), { type: 'module' }),
      },
      libraryMenu: () => host.menu((next) => void use(next), (files) => void shell.importFiles(files)),
    });
  }
  async function use(library: Library): Promise<void> {
    await shell.destroy();
    shell = mount(library);
  }
  shell = mount(host.library);

  // The rendered code carries only class names; this sheet colours them.
  void createSyntaxHighlighter().then((highlighter) => {
    const style = document.createElement('style');
    style.id = 'code-colours'; // an exported page takes it along
    style.textContent = `${highlighter.css('light')}\n${highlighter.css('dark')}`;
    document.head.append(style);
  });

  // ── Commands ──────────────────────────────────────────────────────────
  // On macOS one key press can arrive twice: as a key and from the menu.
  let last = { id: '', at: 0 };
  function run(id: string): boolean {
    const now = performance.now();
    if (last.id === id && now - last.at < 100) return true;
    last = { id, at: now };
    return shell.run(id);
  }
  const platform = detectPlatform();
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const command = commandFor(e, platform, !IN_TAURI);
    if (command && run(command)) e.preventDefault();
  });
  await host.listen?.({
    command: (id) => void run(id),
    openNote: (path) => void shell.openNote(path),
    link: (url) => {
      const link = readAppLink(url);
      if (link) void shell.openLink(link, { save: true });
    },
  });
  if (!IN_TAURI) openPageLink(shell);
  onSystemThemeChange(() => shell.onSystemTheme());

  // ── Files and text from outside ───────────────────────────────────────
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    // An image dropped on the editor is already in the note.
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (e.dataTransfer?.files.length) void shell.importFiles(e.dataTransfer.files);
  });
  document.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain');
    if (!text || !(e.target instanceof Element) || e.target.closest('.cm-editor, input, textarea')) return;
    void shell.importText(text);
  });
  window.addEventListener('beforeunload', (e) => {
    if (shell.workspace.tabs().some((tab) => tab.dirty)) e.preventDefault();
  });

  if (IN_TAURI) {
    const { readHarnessOrError, runHarnessBootPhase } = await import('./harness.js');
    const load = await readHarnessOrError(true);
    if (load.config) await runHarnessBootPhase({ harness: load.config, workspace: shell.workspace, storage: host.library.storage });
  }
}

boot().catch((error: unknown) => {
  // A blank page tells the user nothing, and their notes are safe.
  const message = document.createElement('p');
  message.className = 'boot';
  message.setAttribute('role', 'alert');
  message.textContent = 'OneMark could not start. Your notes are not changed. Reload the page to try again.';
  document.getElementById('app')?.replaceChildren(message);
  throw error;
});

// The web app keeps working without a network. Tauri has its files already.
if (!IN_TAURI && import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('./sw.js').catch(() => undefined));
}
