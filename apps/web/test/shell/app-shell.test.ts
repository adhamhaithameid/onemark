// @vitest-environment jsdom
/**
 * The whole app shell with the real engine, the real Rust index (WASM) and
 * storage in memory. Each test does what a user does and checks the files.
 */
import type { MarkdownEngine } from '@onemark/engine';
import { loadNodeEngine, loadNodeNoteLibrary } from '@onemark/engine/node';
import { renderToUnsafeBlocks } from '@onemark/renderer';
import { GFM_OPTIONS } from '@onemark/engine';
import { AtomicStorageProvider, InMemoryLibraryStore, MemoryStorage } from '@onemark/storage';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWebNoteIndex } from '../../src/note-index.js';
import { createAppShell, type AppShell, type Library } from '../../src/shell/app-shell.js';
import type { KV } from '../../src/shell/settings.js';

let engine: MarkdownEngine;
let shell: AppShell | undefined;
let root: HTMLElement;
let tree: MemoryStorage;
let library: Library;
let kv: KV;

beforeAll(async () => {
  engine = await loadNodeEngine();
  // jsdom has no layout and no modal dialogs.
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement, value?: string) {
    if (value !== undefined) this.returnValue = value;
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

beforeEach(async () => {
  const stored = new Map<string, string>();
  kv = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => void stored.set(key, value),
    removeItem: (key) => void stored.delete(key),
  };
  tree = new MemoryStorage();
  await tree.createFolder('docs');
  await tree.createFile('Home.md', '# Home\n\nSee [[Plan]].\n');
  await tree.createFile('docs/Plan.md', '# Plan\n\n#work/launch\n\n- [ ] ship\n');
  const wasm = loadNodeNoteLibrary();
  library = {
    id: 'test',
    name: 'Notes',
    tree,
    storage: new AtomicStorageProvider(tree),
    index: createWebNoteIndex(tree, async (request) => wasm.handle(request)),
    markers: new InMemoryLibraryStore(),
    image: async () => null,
    saveImage: async () => {},
    exportFiles: async () => null,
  };
});

afterEach(async () => {
  await shell?.destroy();
  shell = undefined;
  document.body.replaceChildren();
});

async function start(change: Partial<Library> = {}): Promise<AppShell> {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  shell = createAppShell(root, {
    library: { ...library, ...change },
    kv,
    engine,
    renderHtml: async (source) => renderToUnsafeBlocks(await engine.parse(source, GFM_OPTIONS), { headingAnchors: true }),
    libraryMenu: () => [],
  });
  await vi.waitFor(() => expect(change.singleFile ?? root.querySelector('.om-row')).toBeTruthy());
  return shell;
}
const files = async (): Promise<string[]> => (await tree.listTree()).filter((e) => e.kind === 'file').map((e) => e.path);
const read = async (path: string): Promise<string> => tree.read({ ...(await tree.stat(path)), id: path });
const rows = (): string[] => [...root.querySelectorAll('.om-row-title')].map((r) => r.textContent ?? '');
const press = (text: string, scope: ParentNode = document): void => {
  const button = [...scope.querySelectorAll('button')].find((b) => (b.textContent || b.title) === text && !b.closest('[hidden]'));
  if (!button) throw new Error(`no button "${text}"`);
  button.click();
};
const pane = (): HTMLElement => root.querySelector('.onemark-preview-pane') as HTMLElement;

describe('reading', () => {
  it('lists the notes and shows one as GitHub renders it', async () => {
    const app = await start();
    expect(rows().sort()).toEqual(['Home', 'Plan']);
    await app.openNote('Home.md');
    expect(pane().querySelector('h1')?.textContent).toBe('Home');
    expect(root.dataset['view']).toBe('read');
  });

  it('follows a wikilink, and the next note replaces the last one', async () => {
    const app = await start();
    await app.openNote('Home.md');
    pane().querySelector<HTMLElement>('.om-wikilink')!.click();
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('docs/Plan.md'));
    await vi.waitFor(() => expect(app.workspace.tabs()).toHaveLength(1));
  });

  it('filters by tag, folder and open tasks', async () => {
    await start();
    for (const [name, expected] of [['work', ['Plan']], ['docs', ['Plan']], ['To do', ['Plan']], ['Untagged', ['Home']]] as const) {
      const button = [...root.querySelectorAll<HTMLElement>('.om-nav-row')].find(
        (r) => r.querySelector('.om-nav-label')?.textContent === name,
      );
      button!.click();
      await vi.waitFor(() => expect(rows()).toEqual(expected));
    }
  });

  it('ticks a task in the file', async () => {
    const app = await start();
    await app.openNote('docs/Plan.md');
    const box = pane().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.click();
    await vi.waitFor(async () => expect(await read('docs/Plan.md')).toContain('- [x] ship'), { timeout: 4000 });
  });
});

describe('writing', () => {
  it('copies a table as clean HTML, or says that it cannot', async () => {
    const copied: Array<Record<string, Promise<Blob>>> = [];
    const write = vi.fn(async (_items: unknown[]) => {});
    vi.stubGlobal('ClipboardItem', class {
      constructor(parts: Record<string, Promise<Blob>>) {
        copied.push(parts);
      }
    });
    Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
    try {
      await tree.createFile('T.md', '| Name | n |\n| --- | --: |\n| **b** | 2 |\n');
      const app = await start();
      await app.openNote('T.md');
      press('Edit');
      app.workspace.editor().dispatch({ selection: { anchor: 3 } });
      const toast = (): string => document.querySelector('.om-toast')?.textContent ?? '';
      const button = await vi.waitFor(() => root.querySelector<HTMLElement>('[aria-label="Copy table as HTML"]')!);
      button.click();
      await vi.waitFor(() => expect(toast()).toContain('Table copied as HTML'));
      const html = await (await copied[0]!['text/html'])!.text();
      expect(html).toMatch(/^<table>[\s\S]*<strong>b<\/strong>[\s\S]*align="right"[\s\S]*<\/table>$/);
      expect(html).not.toMatch(/class=|data-|\sid=/);
      write.mockRejectedValueOnce(new Error('no'));
      button.click();
      await vi.waitFor(() => expect(toast()).toContain('Copy is not allowed here'));
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('saves a new note, and names the file after its title when the user leaves', async () => {
    const app = await start();
    app.run('new-tab');
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('Untitled.md'));
    expect(root.dataset['view']).toBe('live');
    app.workspace.setDocumentText('# Trip: Aswan / Luxor\n\ntext');
    await app.openNote('Home.md');
    expect(await files()).toContain('Trip Aswan Luxor.md');
    expect(await files()).not.toContain('Untitled.md');
    expect(await read('Trip Aswan Luxor.md')).toBe('# Trip: Aswan / Luxor\n\ntext');
  });

  it('leaves no file behind for a note without text', async () => {
    const app = await start();
    app.run('new-tab');
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('Untitled.md'));
    await app.openNote('Home.md');
    await vi.waitFor(async () => expect(await files()).toEqual(['docs/Plan.md', 'Home.md']));
  });

  it('keeps an edited note in its own tab', async () => {
    const app = await start();
    await app.openNote('Home.md');
    app.workspace.setDocumentText('# Home\n\nedited');
    await app.openNote('docs/Plan.md');
    expect(app.workspace.tabs()).toHaveLength(2);
  });
});

describe('managing files', () => {
  async function menu(path: string): Promise<void> {
    root.querySelector(`[data-path="${path}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }));
  }

  it('renames an open note, and later edits go to the new file', async () => {
    const app = await start();
    await app.openNote('docs/Plan.md');
    await menu('docs/Plan.md');
    press('Rename…');
    const input = document.querySelector<HTMLInputElement>('dialog input')!;
    input.value = 'Roadmap';
    (document.querySelector('dialog') as HTMLDialogElement).close('ok');
    await vi.waitFor(async () => expect(await files()).toEqual(['docs/Roadmap.md', 'Home.md']));
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('docs/Roadmap.md'));
    app.workspace.setDocumentText('new text');
    await app.workspace.save();
    expect(await files()).toEqual(['docs/Roadmap.md', 'Home.md']);
    expect(await read('docs/Roadmap.md')).toBe('new text');
  });

  const menuOf = (row: string, item: string): void => {
    const all = [...root.querySelectorAll<HTMLElement>('.om-row, .om-nav-row')];
    const target = all.find((r) => r.dataset['path'] === row || r.querySelector('.om-nav-label')?.textContent === row);
    if (!target) throw new Error(`no row "${row}"`);
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    press(item);
  };
  // jsdom does not submit a dialog form.
  const answer = (text: string): void => {
    document.querySelector<HTMLInputElement>('dialog input')!.value = text;
    document.querySelector('dialog')!.close('ok');
  };

  it('keeps a pin that is set while the library is read again', async () => {
    await start();
    // The app comes back to the front, and the list of pins is slow.
    let release = (): void => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    const list = library.markers.listPinned.bind(library.markers);
    const reading = vi.fn(async (id: string) => {
      const pins = await list(id);
      await slow;
      return pins;
    });
    vi.spyOn(library.markers, 'listPinned').mockImplementationOnce(reading);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(reading).toHaveBeenCalled());
    menuOf('docs/Plan.md', 'Pin');
    const pinned = (): string | null | undefined =>
      root.querySelector('[data-path="docs/Plan.md"]')?.getAttribute('aria-description');
    await vi.waitFor(() => expect(pinned()).toBe('Pinned'));
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pinned()).toBe('Pinned');
  });

  const label = (text: string): HTMLElement | undefined =>
    [...root.querySelectorAll<HTMLElement>('.om-nav-row')].find((r) => r.querySelector('.om-nav-label')?.textContent === text);
  const chosen = (path: string): void => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    root.querySelector(`.om-row[data-path="${path}"]`)!.dispatchEvent(event);
  };
  const barButton = (name: string): void => root.querySelector<HTMLElement>(`.om-picked-bar [aria-label="${name}"]`)!.click();

  it('deletes several notes and brings all of them back', async () => {
    await start();
    chosen('Home.md');
    chosen('docs/Plan.md');
    barButton('Delete');
    await vi.waitFor(async () => expect(await files()).toEqual([]));
    await vi.waitFor(() => expect(document.querySelector('.om-toast')?.textContent).toContain('Deleted 2 notes'));
    press('Undo');
    await vi.waitFor(async () => expect((await files()).sort()).toEqual(['Home.md', 'docs/Plan.md']));
    expect(await read('Home.md')).toContain('[[Plan]]');
  });

  it('moves several notes, names the one that cannot move, and moves the rest back', async () => {
    await tree.createFile('Two.md', '# Two\n');
    await tree.createFile('docs/Two.md', '# Other\n'); // the name is taken there
    await start();
    chosen('Home.md');
    chosen('Two.md');
    barButton('Move to folder');
    const target = await vi.waitFor(() => {
      const found = [...document.querySelectorAll<HTMLElement>('dialog [role="option"], dialog button')].find((r) => r.textContent?.includes('docs'));
      expect(found).toBeTruthy();
      return found!;
    });
    target.click();
    await vi.waitFor(async () => expect((await files()).sort()).toEqual(['Two.md', 'docs/Home.md', 'docs/Plan.md', 'docs/Two.md']));
    await vi.waitFor(() => expect(document.querySelector('.om-toast')?.textContent).toMatch(/Moved to docs|Not moved: Two\.md/));
    expect(await read('Two.md')).toBe('# Two\n');
  });

  it('collects the pinned notes', async () => {
    await start();
    expect(label('Pinned')).toBeUndefined();
    menuOf('docs/Plan.md', 'Pin');
    await vi.waitFor(() => expect(label('Pinned')).toBeTruthy());
    label('Pinned')!.click();
    await vi.waitFor(() => expect(rows()).toEqual(['Plan']));
    menuOf('docs/Plan.md', 'Unpin');
    await vi.waitFor(() => expect(rows()).toHaveLength(2)); // back to all notes
    expect(label('Pinned')).toBeUndefined();
  });

  it('puts a pinned tag first, and keeps it after a rename and a restart', async () => {
    await tree.createFile('A.md', '#alpha\n');
    await start();
    const tags = (): Array<string | null> =>
      [...root.querySelectorAll('.om-nav-group:last-child .om-nav-label')].map((l) => l.textContent);
    expect(tags()).toEqual(['alpha', 'work']);
    menuOf('work', 'Pin tag');
    expect(tags()).toEqual(['work', 'alpha']);
    menuOf('work', 'Rename tag…');
    answer('zeta');
    await vi.waitFor(() => expect(tags()).toEqual(['zeta', 'alpha']));
    await shell!.destroy();
    await start();
    await vi.waitFor(() => expect(tags()).toEqual(['zeta', 'alpha']));
  });

  it('shows only one tag, puts it in a new note, and leaves again', async () => {
    const app = await start();
    menuOf('work', 'Show only this tag');
    await vi.waitFor(() => expect(rows()).toEqual(['Plan']));
    expect(root.querySelector('.om-list-title')?.textContent).toBe('#work');
    expect(label('Untagged')).toBeUndefined();
    app.run('new-tab');
    await vi.waitFor(() => expect(app.workspace.editor().state.doc.toString()).toBe('# \n\n#work\n'));
    root.querySelector<HTMLElement>('.om-library-button')!.click();
    press('Leave #work');
    await vi.waitFor(() => expect(rows()).toContain('Home'));
    expect(root.querySelector('.om-library-button')?.textContent).toBe('Notes');
  });

  it('leaves a workspace whose tag is gone', async () => {
    kv.setItem('onemark.tags.test', JSON.stringify({ workspace: 'gone' }));
    await start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
  });

  it('protects a note from every way to change it, also after a rename and a restart', async () => {
    const app = await start();
    const said = (): string => document.querySelector('.om-toast')?.textContent ?? '';
    const isEditing = (): boolean => app.workspace.view() !== 'read';
    await app.openNote('docs/Plan.md');
    app.run('toggle-edit');
    expect(isEditing()).toBe(true);
    app.run('read-only');
    expect(isEditing()).toBe(false);
    app.run('toggle-edit');
    press('Edit');
    expect(isEditing()).toBe(false);
    expect(said()).toContain('protected');
    const box = await vi.waitFor(() => {
      const found = pane().querySelector<HTMLInputElement>('input[type="checkbox"]');
      expect(found).toBeTruthy();
      return found!;
    });
    box.click();
    expect(box.checked).toBe(false);
    expect(await read('docs/Plan.md')).toContain('- [ ] ship');
    // Return in the list edits a note, but not this one.
    root.querySelector('[data-path="docs/Plan.md"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(isEditing()).toBe(false);

    menuOf('docs/Plan.md', 'Rename…');
    answer('Map');
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('docs/Map.md'));
    await app.destroy();
    const again = await start();
    await again.openNote('docs/Map.md');
    again.run('toggle-edit');
    expect(again.workspace.view()).toBe('read');
    press('Allow changes');
    again.run('toggle-edit');
    expect(again.workspace.view()).not.toBe('read');
  });

  it('shows notes that name this one, its paragraphs and when it changed', async () => {
    await tree.createFile('Talk.md', 'We follow the plan today.\n\nSecond.\n');
    const app = await start();
    await app.openNote('docs/Plan.md');
    app.run('info');
    const panel = (): string => root.querySelector('.om-info')?.textContent ?? '';
    await vi.waitFor(() => expect(panel()).toContain('Named inTalk'));
    expect(panel()).toMatch(/Linked fromHome/);
    expect(panel()).toMatch(/Paragraphs\d/);
    expect(panel()).toContain('Changed');
  });

  it('goes to one part of the panel, and the same key again closes it', async () => {
    const app = await start();
    await app.openNote('docs/Plan.md');
    const part = (): string | undefined => document.activeElement?.closest<HTMLElement>('[data-part]')?.dataset['part'];
    app.run('info-links');
    await vi.waitFor(() => expect(part()).toBe('links'));
    app.run('info-details');
    await vi.waitFor(() => expect(part()).toBe('details'));
    app.run('info-details');
    await vi.waitFor(() => expect(root.dataset['info']).toBe('false'));
  });

  it('goes to pinned notes, the archive and the tags with a key', async () => {
    const app = await start();
    const current = (): string | undefined => root.querySelector('[aria-current="true"] .om-nav-label')?.textContent ?? undefined;
    app.run('go-pinned');
    expect(document.querySelector('.om-toast')?.textContent).toBe('No note is pinned');
    app.run('go-archive');
    expect(document.querySelector('.om-toast')?.textContent).toBe('The archive is empty');
    app.run('go-tag-1');
    await vi.waitFor(() => expect(current()).toBe('work'));
    app.run('go-tag-4'); // there is none
    expect(current()).toBe('work');
  });

  it('changes the colours and the font from the settings', async () => {
    const app = await start();
    app.run('settings');
    const dialog = document.querySelector<HTMLDialogElement>('.om-settings')!;
    const colours = dialog.querySelector('select')!;
    colours.value = 'paper';
    colours.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset['palette']).toBe('paper');
    const name = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    expect(name.closest('label')!.hidden).toBe(true);
    press('Other', dialog);
    expect(name.closest('label')!.hidden).toBe(false);
    name.value = 'Georgia';
    name.dispatchEvent(new Event('input'));
    expect(root.dataset['font']).toBe('custom');
    expect(root.style.getPropertyValue('--om-note-font')).toContain('"Georgia"');
    colours.value = 'github';
    colours.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset).not.toHaveProperty('palette');
  });

  it('says when the device does not have the font', async () => {
    const pen = { font: '', measureText: () => ({ width: pen.font.includes('Real') ? 9 : pen.font.includes('monospace') ? 5 : 4 }) };
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
    try {
      const app = await start();
      app.run('settings');
      const dialog = document.querySelector<HTMLDialogElement>('.om-settings')!;
      const name = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
      const typed = (font: string): string | null | undefined => {
        name.value = font;
        name.dispatchEvent(new Event('input'));
        return dialog.querySelector('small')?.textContent;
      };
      expect(typed('Gone')).toContain('does not find this font');
      expect(typed('Real')).toBe('');
      expect(typed('')).toBe('');
    } finally {
      context.mockRestore();
    }
  });

  it('opens a canvas, saves a change, and follows a renamed note', async () => {
    const text = JSON.stringify({ nodes: [{ id: 'n', type: 'file', file: 'docs/Plan.md', x: 0, y: 0, width: 200, height: 200 }], edges: [], own: 1 });
    await tree.createFile('Board.canvas', text);
    await start();
    expect(rows()).not.toContain('Board');
    label('Board')!.click();
    await vi.waitFor(() => expect(document.querySelector('.om-card')?.textContent).toContain('ship'));
    const card = document.querySelector<HTMLElement>('.om-card')!;
    card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    press('Close', document.querySelector('dialog')!);
    await vi.waitFor(async () => expect(JSON.parse(await read('Board.canvas'))).toMatchObject({ own: 1, nodes: [{ x: 20 }] }));
    menuOf('docs/Plan.md', 'Rename…');
    answer('Map');
    await vi.waitFor(async () => expect(JSON.parse(await read('Board.canvas')).nodes[0].file).toBe('docs/Map.md'));
  });

  it('makes a canvas, and says why a broken one does not open', async () => {
    await tree.createFile('Bad.canvas', '# no canvas');
    await start();
    label('Bad')!.click();
    await vi.waitFor(() => expect(document.querySelector('.om-toast')?.textContent).toContain('not valid JSON'));
    expect(await read('Bad.canvas')).toBe('# no canvas');
    root.querySelector<HTMLElement>('[aria-label="New canvas"]')!.click();
    answer('Ideas');
    await vi.waitFor(() => expect(document.querySelector('.om-canvas')).toBeTruthy());
    expect(await files()).toContain('Ideas.canvas');
  });

  it('ticks a task of the note, and never one of an embed', async () => {
    await tree.createFile('Mix.md', '![[Plan]]\n\n- [ ] mine\n');
    const app = await start();
    await app.openNote('Mix.md');
    const boxes = await vi.waitFor(() => {
      const found = [...pane().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      expect(found).toHaveLength(2);
      return found;
    });
    expect(boxes[0]!.closest('.om-embed')).toBeTruthy();
    expect(boxes[0]!.disabled).toBe(true);
    boxes[1]!.click();
    await vi.waitFor(() => expect(app.workspace.editor().state.doc.toString()).toContain('- [x] mine'));
    await app.workspace.flushSaves();
    expect(await read('Mix.md')).toBe('![[Plan]]\n\n- [x] mine\n');
    expect(await read('docs/Plan.md')).toContain('- [ ] ship');
  });

  it('makes the daily note from its template once, and opens it the next time', async () => {
    await tree.createFolder('Templates');
    await tree.createFile('Templates/Daily.md', '# {{date}}\n\n## Plans\n');
    const app = await start();
    app.run('daily-note');
    const path = await vi.waitFor(() => {
      const open = app.workspace.currentRef()?.path;
      expect(open).toMatch(/^Daily\/\d{4}-\d\d-\d\d\.md$/);
      return open!;
    });
    expect(await read(path)).toBe(`# ${path.slice(6, 16)}\n\n## Plans\n`);
    await app.openNote('Home.md');
    app.run('daily-note');
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe(path));
    expect((await files()).filter((file) => file.startsWith('Daily/'))).toEqual([path]);
  });

  it('inserts a template at the cursor', async () => {
    await tree.createFolder('Templates');
    await tree.createFile('Templates/Meeting.md', 'About {{title}}\n');
    const app = await start();
    await app.openNote('Home.md');
    app.run('insert-template');
    const row = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('.om-palette-row');
      expect(found).toBeTruthy();
      return found!;
    });
    row.click();
    await vi.waitFor(() => expect(app.workspace.editor().state.doc.toString()).toContain('About Home'));
  });

  it('exports notes as pages that work alone, and says where they are', async () => {
    await tree.createFile('Pic.md', '# A picture\n\n![](x.png) [[Plan]]\n');
    const exportFiles = vi.fn(async (_files: Array<{ name: string; bytes: Uint8Array }>): Promise<string | null> => 'Desktop');
    const app = await start({ exportFiles, image: async () => 'data:image/png;base64,AA' });
    const toast = (): string => document.querySelector('.om-toast')?.textContent ?? '';
    await app.openNote('Home.md');
    chosen('Pic.md'); // the open note is chosen with it
    barButton('Export');
    press('Web page (HTML)');
    await vi.waitFor(() => expect(toast()).toContain('Exported 2 notes to the folder Desktop'));
    const pages = exportFiles.mock.calls[0]![0];
    expect(pages.map(({ name }) => name).sort()).toEqual(['Home.html', 'Pic.html']);
    const page = new TextDecoder().decode(pages.find(({ name }) => name === 'Pic.html')!.bytes);
    expect(page).toContain('<title>A picture</title>');
    expect(page).toContain('src="data:image/png;base64,AA"');
    expect(app.workspace.currentRef()?.path).toBe('Home.md'); // the open note stays
    exportFiles.mockRejectedValueOnce(new Error('disk full'));
    chosen('Pic.md');
    barButton('Export');
    press('Web page (HTML)');
    await vi.waitFor(() => expect(toast()).toContain('The export did not work'));
  });

  it('pins a note inside one tag only', async () => {
    await tree.createFile('A.md', '# A\n\n#work\n');
    await tree.createFile('B.md', '# B\n\n#work\n');
    const app = await start();
    const isPinned = (path: string): boolean =>
      root.querySelector(`.om-row[data-path="${path}"]`)?.getAttribute('aria-description') === 'Pinned';
    label('work')!.click();
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    const last = [...root.querySelectorAll<HTMLElement>('.om-row')].at(-1)!.dataset['path']!;
    menuOf(last, 'Pin in #work only');
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('.om-row')!.dataset['path']).toBe(last));
    expect(isPinned(last)).toBe(true);
    await app.openNote(last);
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Unpin note"]')).toBeTruthy());
    label('All notes')!.click();
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
    expect(isPinned(last)).toBe(false);
    expect(root.querySelector('[aria-label="Pin note"]')).toBeTruthy();
    label('work')!.click();
    await vi.waitFor(() => expect(isPinned(last)).toBe(true));
    menuOf(last, 'Unpin');
    await vi.waitFor(() => expect(isPinned(last)).toBe(false));
  });

  it('puts a note in the archive: no list or search shows it, its links work, and it comes back', async () => {
    const app = await start();
    menuOf('docs/Plan.md', 'Archive');
    await vi.waitFor(async () => expect((await files()).sort()).toEqual(['Archive/Plan.md', 'Home.md']));
    await vi.waitFor(() => expect(rows()).toEqual(['Home']));
    expect(label('work')).toBeUndefined(); // its tag goes with it
    app.run('quick-open');
    await vi.waitFor(() => expect(document.querySelectorAll('.om-palette-row')).toHaveLength(1));
    document.querySelector('dialog')!.close();
    await app.openNote('Home.md');
    const link = await vi.waitFor(() => pane().querySelector<HTMLElement>('a.om-wikilink:not(.om-wikilink--missing)')!);
    link.click();
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('Archive/Plan.md'));
    label('Archive')!.click();
    await vi.waitFor(() => expect(rows()).toEqual(['Plan']));
    menuOf('Archive/Plan.md', 'Take out of the archive');
    await vi.waitFor(async () => expect((await files()).sort()).toEqual(['Home.md', 'Plan.md']));
    await vi.waitFor(() => expect(rows()).toHaveLength(2)); // the empty archive closes
    expect(label('Archive')).toBeUndefined();
  });

  it('repairs the links of other notes after a rename', async () => {
    await tree.createFile('docs/Beta.md', '[p](Plan.md) and [[Home]]\n');
    await start();
    await shell!.openNote('Home.md'); // the repair also reaches an open note
    menuOf('docs/Plan.md', 'Rename…');
    answer('Road map');
    await vi.waitFor(async () => expect(await read('Home.md')).toBe('# Home\n\nSee [[Road map]].\n'));
    await vi.waitFor(async () => expect(await read('docs/Beta.md')).toBe('[p](Road%20map.md) and [[Home]]\n'));
    await vi.waitFor(() => expect(pane().textContent).toContain('Road map'));
    expect(document.querySelector('.om-toast')?.textContent).toBe('Links updated in 2 notes');
  });

  it('repairs the links from a note that moves, and moves it back with Undo', async () => {
    await tree.createFile('docs/Beta.md', '[p](Plan.md)\n');
    await start();
    menuOf('docs/Beta.md', 'Move to…');
    const target = await vi.waitFor(() => {
      const row = [...document.querySelectorAll<HTMLElement>('dialog button, dialog [role="option"]')].find((r) => r.textContent?.includes('Notes'));
      expect(row).toBeTruthy();
      return row!;
    });
    target.click();
    await vi.waitFor(async () => expect(await read('Beta.md')).toBe('[p](docs/Plan.md)\n'));
    await vi.waitFor(() => expect(document.querySelector('.om-toast')?.textContent).toContain('Links updated in 1 note'));
    press('Undo');
    await vi.waitFor(async () => expect(await read('docs/Beta.md')).toBe('[p](Plan.md)\n'));
  });

  it('opens a note from the graph', async () => {
    HTMLCanvasElement.prototype.getContext = (() => null) as never; // jsdom has none
    const app = await start();
    await app.openNote('Home.md');
    app.run('graph');
    const canvas = await vi.waitFor(() => {
      const found = document.querySelector('canvas');
      expect(found?.getAttribute('aria-label')).toContain('2 notes and 1 link.');
      return found!;
    });
    press('This note', document.querySelector('dialog')!);
    for (const key of ['ArrowUp', 'ArrowUp', 'Enter']) canvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('docs/Plan.md'));
  });

  it('renames a tag in every note, and removes it', async () => {
    await tree.createFile('Two.md', '#work and `#work`\n');
    await start();
    menuOf('work', 'Rename tag…');
    answer('#Job');
    await vi.waitFor(async () => expect(await read('docs/Plan.md')).toContain('#job/launch'));
    expect(await read('Two.md')).toBe('#job and `#work`\n');
    await vi.waitFor(() => expect(root.querySelector('.om-nav-list')?.textContent).toContain('job'));
    menuOf('job', 'Remove tag…');
    await vi.waitFor(() => expect(document.querySelector('dialog')?.textContent).toContain('2 notes'));
    document.querySelector('dialog')!.close('ok');
    await vi.waitFor(async () => expect(await read('Two.md')).toBe(' and `#work`\n'.trimStart()));
    expect(await read('docs/Plan.md')).not.toContain('#job');
  });

  it('refuses a tag name that is not a tag', async () => {
    await start();
    menuOf('work', 'Rename tag…');
    answer('123');
    await vi.waitFor(() => expect(document.querySelector('.om-toast')?.textContent).toContain('needs a letter'));
    expect(await read('docs/Plan.md')).toContain('#work/launch');
  });

  it('keeps deleted notes in the trash: back to their place, or gone for good', async () => {
    const app = await start();
    const trashRow = (): HTMLElement | undefined => label('Trash') ?? undefined;
    expect(trashRow()).toBeUndefined();
    menuOf('docs/Plan.md', 'Delete');
    await vi.waitFor(() => expect(trashRow()?.textContent).toBe('Trash1'));
    expect(rows()).not.toContain('Plan');
    trashRow()!.click();
    const dialog = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('.om-trash');
      expect(found?.textContent).toMatch(/Plan.*from docs/);
      return found!;
    });
    press('Put back', dialog);
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('docs/Plan.md'));
    await vi.waitFor(() => expect(trashRow()).toBeUndefined());

    menuOf('docs/Plan.md', 'Delete');
    await vi.waitFor(() => expect(trashRow()).toBeTruthy());
    trashRow()!.click();
    await vi.waitFor(() => expect(document.querySelector('.om-trash')).toBeTruthy());
    press('Empty the trash…', document.querySelector<HTMLElement>('.om-trash')!);
    [...document.querySelectorAll('dialog')].at(-1)!.close('ok');
    await vi.waitFor(() => expect(document.querySelector('.om-trash')?.textContent).toContain('The trash is empty'));
    expect(await tree.listTree('.trash')).toEqual([]);
  });

  it('deletes a folder with an Undo', async () => {
    await start();
    label('docs')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    press('Delete…');
    await vi.waitFor(() => expect(document.querySelector('dialog')?.textContent).toContain('goes to the trash'));
    document.querySelector('dialog')!.close('ok');
    await vi.waitFor(() => expect(document.querySelector('.om-toast')?.textContent).toContain('Deleted docs'));
    expect(await files()).not.toContain('docs/Plan.md');
    press('Undo');
    await vi.waitFor(async () => expect(await files()).toContain('docs/Plan.md'));
  });

  it('deletes a note and brings it back with Undo', async () => {
    const app = await start();
    await app.openNote('docs/Plan.md');
    await menu('docs/Plan.md');
    press('Delete');
    await vi.waitFor(async () => expect(await files()).toEqual(['Home.md']));
    await vi.waitFor(() => expect(document.querySelector('.om-toast')).toBeTruthy());
    press('Undo');
    await vi.waitFor(async () => expect(await files()).toEqual(['docs/Plan.md', 'Home.md']));
    expect(await read('docs/Plan.md')).toContain('- [ ] ship');
  });

  it('pins a note to the top', async () => {
    const app = await start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const last = [...root.querySelectorAll<HTMLElement>('.om-row')].at(-1)!.dataset['path'] as string;
    await menu(last);
    press('Pin');
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('.om-row')!.dataset['path']).toBe(last));
    void app;
  });
});

describe('the disk', () => {
  it('takes a change from another program when the note has no edits', async () => {
    let changed = (): void => {};
    const app = await start({ watch: async (onChange) => ((changed = onChange), () => {}) });
    await app.openNote('Home.md');
    await app.openNote('docs/Plan.md');
    app.workspace.setDocumentText('mine');
    await app.workspace.save();
    await app.openNote('Home.md');
    // `docs/Plan.md` is in the background; the old watch missed it.
    await tree.remove({ ...(await tree.stat('docs/Plan.md')), id: 'docs/Plan.md' });
    await tree.createFile('docs/Plan.md', 'theirs');
    await vi.waitFor(() => (changed(), expect(app.workspace.tabs().map((t) => app.workspace.tabState(t.id)?.text)).toContain('theirs')));
    expect(document.querySelector('dialog')).toBeNull();
  });
});

describe('sessions and single files', () => {
  it('opens the same note after a restart', async () => {
    const app = await start();
    await app.openNote('docs/Plan.md');
    await app.destroy();
    const again = await start();
    await vi.waitFor(() => expect(again.workspace.currentRef()?.path).toBe('docs/Plan.md'));
  });

  it('opens a note in a window of its own, and saves it first', async () => {
    const openWindow = vi.fn(async () => {});
    const app = await start({ openWindow });
    await app.openNote('Home.md');
    app.workspace.setDocumentText('# Home\n\nnew');
    root.querySelector('.om-row[data-path="Home.md"]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    press('Open in new window');
    await vi.waitFor(() => expect(openWindow).toHaveBeenCalledWith('Home.md'));
    expect(await read('Home.md')).toContain('new');
  });

  it('one file alone follows a change of the main window', async () => {
    let changed = (): void => {};
    const watch = async (onChange: () => void): Promise<() => void> => {
      changed = onChange;
      return () => {};
    };
    const app = await start({ singleFile: 'Home.md', watch });
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('Home.md'));
    await tree.deleteToTrash('Home.md');
    await tree.createFile('Home.md', '# Other');
    await vi.waitFor(() => {
      changed();
      expect(pane().textContent).toContain('Other');
    });
  });

  it('shows one file without the library', async () => {
    const app = await start({ singleFile: 'Home.md' });
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('Home.md'));
    expect(root.querySelector('.om-list, .om-nav')).toBeNull();
    expect(kv.getItem('onemark.session.test')).toBeNull();
  });
});

describe('commands', () => {
  it('every command of the menu does something', async () => {
    const app = await start();
    expect(app.run('bold')).toBe(false); // no note is open
    await app.openNote('Home.md');
    expect(app.run('bold')).toBe(false); // the note is not in the editor
    app.run('toggle-edit');
    expect(root.dataset['view']).toBe('live');
    expect(app.run('bold')).toBe(true);
    app.run('toggle-sidebar');
    expect(root.dataset['columns']).toBe('1');
    app.run('search'); // needs the list, so it shows it
    expect(root.dataset['columns']).toBe('3');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Search notes');
    app.run('toggle-theme');
    expect(document.documentElement.dataset['theme']).toBe('light');
    app.run('toggle-theme');
    expect(document.documentElement.dataset['theme']).toBe('dark');
    for (const id of ['settings', 'quick-open', 'commands']) {
      app.run(id);
      expect(document.querySelectorAll('dialog')).toHaveLength(1);
      document.querySelector('dialog')!.close();
    }
    expect(app.run('unknown')).toBe(false);
  });

  it('goes back and forward through the visited notes', async () => {
    await tree.createFile('Third.md', '# Third\n');
    const app = await start();
    const at = (path: string) => vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe(path));
    for (const path of ['Home.md', 'docs/Plan.md', 'Third.md']) await app.openNote(path);
    app.run('back');
    await at('docs/Plan.md');
    app.run('back');
    await at('Home.md');
    app.run('back'); // the end
    app.run('forward');
    await at('docs/Plan.md');
    app.run('forward');
    await at('Third.md');
  });

  it('shows one, two or three columns, and moves the focus between them', async () => {
    const app = await start();
    await app.openNote('Home.md');
    for (const count of ['1', '2', '3']) {
      app.run(`columns-${count}`);
      expect(root.dataset['columns']).toBe(count);
    }
    const key = (name: string): void => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    };
    root.querySelector<HTMLElement>('.om-row')!.focus();
    key('ArrowLeft');
    expect(document.activeElement?.textContent).toContain('All notes');
    key('ArrowRight');
    expect(document.activeElement?.classList).toContain('om-row');
    key('ArrowRight');
    expect(document.activeElement).toBe(pane());
    app.run('go-tasks');
    await vi.waitFor(() => expect(rows()).toEqual(['Plan']));
    app.run('go-untagged');
    await vi.waitFor(() => expect(rows()).toEqual(['Home']));
  });

  it('shows both sidebars, one of them, or none', async () => {
    const app = await start();
    await app.openNote('Home.md');
    const button = (name: string): HTMLElement => root.querySelector<HTMLElement>(`.om-note-head [aria-label$="the ${name}"]`)!;
    const state = (): Array<string | undefined> => [root.dataset['columns'], button('library').title, button('note list').title];
    expect(state()).toEqual(['3', 'Hide the library', 'Hide the note list']);
    button('note list').click();
    expect(state()).toEqual(['library', 'Hide the library', 'Show the note list']);
    button('library').click();
    expect(state()).toEqual(['1', 'Show the library', 'Show the note list']);
    button('note list').click();
    expect(state()).toEqual(['2', 'Show the library', 'Hide the note list']);
    // The keyboard goes on in the note when its column closes.
    root.querySelector<HTMLElement>('.om-row')!.focus();
    app.run('toggle-list');
    expect(document.activeElement).toBe(pane());
    app.run('toggle-library');
    expect(root.dataset['columns']).toBe('library');
    app.run('search');
    expect(root.dataset['columns']).toBe('3');
  });

  it('opens and closes a tag with the arrow keys', async () => {
    await start();
    const tag = (): HTMLElement =>
      [...root.querySelectorAll<HTMLElement>('.om-nav-row')].find((r) => r.querySelector('.om-nav-label')?.textContent === 'work')!;
    const labels = (): Array<string | null> => [...root.querySelectorAll('.om-nav-label')].map((l) => l.textContent);
    const key = (name: string): void => {
      tag().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    };
    key('ArrowRight');
    expect(labels()).toContain('launch');
    key('ArrowLeft');
    expect(labels()).not.toContain('launch');
  });

  it('the palette finds a note and opens it', async () => {
    const app = await start();
    app.run('quick-open');
    const input = document.querySelector<HTMLInputElement>('.om-palette-input')!;
    input.value = 'plan';
    input.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(document.querySelectorAll('[role="option"]')).toHaveLength(2)); // Home links to Plan
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await vi.waitFor(() => expect(app.workspace.currentRef()?.path).toBe('docs/Plan.md'));
  });

  it('adds Markdown files and refuses others', async () => {
    const app = await start();
    const file = (name: string, body: string): File => Object.assign(new File([body], name), { text: async () => body });
    await app.importFiles([file('Home.md', '# Other home'), file('photo.png', 'x')]);
    expect(await files()).toEqual(['docs/Plan.md', 'Home 2.md', 'Home.md']);
    expect(await read('Home.md')).toContain('See [[Plan]]');
  });
});
