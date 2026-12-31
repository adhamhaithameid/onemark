// @vitest-environment jsdom
/** Quick notes, themes, links and the library in the whole shell, with files in memory. */
import type { MarkdownEngine } from '@onemark/engine';
import { GFM_OPTIONS } from '@onemark/engine';
import { loadNodeEngine, loadNodeNoteLibrary } from '@onemark/engine/node';
import { renderToUnsafeBlocks } from '@onemark/renderer';
import { AtomicStorageProvider, InMemoryLibraryStore, MemoryStorage } from '@onemark/storage';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { createWebNoteIndex } from '../../src/note-index.js';
import { createAppShell, type AppShell, type ExportedFile } from '../../src/shell/app-shell.js';
import type { KV } from '../../src/shell/settings.js';

let engine: MarkdownEngine;
let shell: AppShell;
let root: HTMLElement;
let tree: MemoryStorage;
let kv: KV;
let exported: ExportedFile[];

beforeAll(async () => {
  engine = await loadNodeEngine();
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement, value?: string) {
    if (value !== undefined) this.returnValue = value;
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

async function start(): Promise<void> {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  const wasm = loadNodeNoteLibrary();
  shell = createAppShell(root, {
    library: {
      id: 'test',
      name: 'Notes',
      tree,
      storage: new AtomicStorageProvider(tree),
      index: createWebNoteIndex(tree, async (request) => wasm.handle(request)),
      markers: new InMemoryLibraryStore(),
      image: async () => null,
      saveImage: async () => {},
      exportFiles: async (files) => {
        exported = files;
        return '';
      },
    },
    kv,
    engine,
    renderHtml: async (source) => renderToUnsafeBlocks(await engine.parse(source, GFM_OPTIONS), { headingAnchors: true }),
    libraryMenu: () => [],
  });
  await vi.waitFor(() => expect(root.querySelector('.om-row')).toBeTruthy());
}
beforeEach(async () => {
  const stored = new Map<string, string>();
  kv = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value), removeItem: (key) => void stored.delete(key) };
  tree = new MemoryStorage();
  await tree.createFolder('docs');
  await tree.createFolder('Quick Notes');
  await tree.createFile('docs/Plan.md', '# Plan\n\n#work\n');
  await tree.createFile('Quick Notes/Milk.md', '---\ncolor: blue\n---\n\nBuy **milk**\n\n- [ ] bread\n');
  await start();
});
afterEach(async () => {
  await shell.destroy();
  document.body.replaceChildren();
  delete document.documentElement.dataset['look'];
});

const read = async (path: string): Promise<string> => tree.read({ ...(await tree.stat(path)), id: path });
const files = async (): Promise<string[]> => (await tree.listTree()).filter((e) => e.kind === 'file').map((e) => e.path);
const board = (): HTMLElement => document.querySelector('.om-quick') as HTMLElement;
const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.om-quick-card')];
function press(text: string, scope: ParentNode = document): void {
  const button = [...scope.querySelectorAll('button')].find((b) => b.textContent === text || b.getAttribute('aria-label') === text);
  if (!button) throw new Error(`no button "${text}"`);
  button.click();
}
async function openBoard(): Promise<HTMLTextAreaElement> {
  shell.run('quick-note');
  await vi.waitFor(() => expect(cards().length).toBeGreaterThan(0));
  return board().querySelector('.om-quick-new textarea') as HTMLTextAreaElement;
}

it('shows the cards as finished pages, and adds one in the chosen colour', async () => {
  const field = await openBoard();
  await vi.waitFor(() => expect(cards()[0]!.querySelector('strong')?.textContent).toBe('milk'));
  expect(cards()[0]!.dataset['colour']).toBe('blue');
  board().querySelector<HTMLInputElement>('input[value="pink"]')!.click();
  field.value = 'Call Mona';
  press('Add note', board());
  await vi.waitFor(async () => expect(await files()).toContain('Quick Notes/Call Mona.md'));
  expect(await read('Quick Notes/Call Mona.md')).toBe('---\ncolor: pink\n---\n\nCall Mona\n');
  await vi.waitFor(() => expect(cards()).toHaveLength(2));
  expect(field.value).toBe('');
});

it('filters by colour, and changes the colour of a card', async () => {
  await openBoard();
  await shell.openLink({ do: 'quick-note', text: 'Second', colour: 'green' }, { save: true });
  await vi.waitFor(() => expect(cards()).toHaveLength(2));
  press('Green1', board());
  expect(cards()).toHaveLength(1);
  press('Colour: Green', cards()[0]);
  // The menu must be in the dialog: the rest of the page is dead.
  const menu = document.querySelector('.om-menu')!;
  expect(menu.closest('dialog')).toBeTruthy();
  press('Purple', menu);
  await vi.waitFor(async () => expect(await read('Quick Notes/Second.md')).toContain('color: purple'));
});

it('writes a card in its place, and ticks a task', async () => {
  await openBoard();
  press('Edit Milk');
  const input = cards()[0]!.querySelector('textarea')!;
  expect(input.value).toBe('Buy **milk**\n\n- [ ] bread');
  input.value += '\n- [ ] eggs';
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await vi.waitFor(async () => expect(await read('Quick Notes/Milk.md')).toBe('---\ncolor: blue\n---\n\nBuy **milk**\n\n- [ ] bread\n- [ ] eggs\n'));
  expect(document.querySelector('dialog[open]')).toBeTruthy();
  await vi.waitFor(() => expect(cards()[0]!.querySelectorAll('input[type="checkbox"]')).toHaveLength(2));
  cards()[0]!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!.click();
  await vi.waitFor(async () => expect(await read('Quick Notes/Milk.md')).toContain('- [ ] bread\n- [x] eggs'));
});

it('never writes over a change of another program', async () => {
  await openBoard();
  press('Edit Milk');
  const input = cards()[0]!.querySelector('textarea')!;
  await new AtomicStorageProvider(tree).put({ name: 'Quick Notes/Milk.md', content: 'Other text\n' });
  input.value = 'Mine';
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await vi.waitFor(() => expect(document.querySelector('.om-toast')?.textContent).toContain('changed in the meantime'));
  expect(await read('Quick Notes/Milk.md')).toBe('Other text\n');
});

it('saves the text of the field when the board closes', async () => {
  const field = await openBoard();
  field.value = 'Not added yet';
  field.dispatchEvent(new Event('input'));
  press('Close', board());
  await vi.waitFor(async () => expect(await files()).toContain('Quick Notes/Not added yet.md'));
});

it('a link adds a note or opens one, and nothing outside the library', async () => {
  await shell.openLink({ do: 'quick-note', text: 'From Siri' }, { save: true });
  expect(await read('Quick Notes/From Siri.md')).toContain('color: yellow');
  await shell.openLink({ do: 'open', path: 'docs/Plan.md' }, { save: true });
  expect(shell.workspace.currentRef()?.path).toBe('docs/Plan.md');
  await shell.openLink({ do: 'open', path: '../../secret.md' }, { save: true });
  expect(shell.workspace.currentRef()?.path).toBe('docs/Plan.md');
  // From a web page the text waits.
  const before = await files();
  await shell.openLink({ do: 'quick-note', text: 'From a page' }, { save: false });
  expect(board().querySelector('textarea')!.value).toBe('From a page');
  // Closing the board is not a yes to a text of somebody else.
  press('Close', board());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await files()).toEqual(before);
});

it('makes a theme, paints it, exports it, and deletes it with a way back', async () => {
  shell.run('themes');
  press('New theme…');
  const form = [...document.querySelectorAll('dialog')].at(-1)!;
  form.querySelector<HTMLInputElement>('input[type="text"]')!.value = 'Sea';
  const page = form.querySelector<HTMLInputElement>('[aria-label="Page, light"]')!;
  page.value = '#e0f0ff';
  page.dispatchEvent(new Event('input'));
  form.close('ok');
  const html = document.documentElement;
  await vi.waitFor(() => expect(html.style.getPropertyValue('--om-bg')).toBe('#e0f0ff'));
  expect(html.dataset['palette']).toBe('own');
  press('Change Sea');
  press('Export…');
  await vi.waitFor(() => expect(exported[0]!.name).toBe('Sea.onemark-theme.json'));
  expect(new TextDecoder().decode(exported[0]!.bytes)).toContain('"background": "#e0f0ff"');
  press('Change Sea');
  press('Delete', document.querySelector('.om-menu')!);
  expect(html.style.getPropertyValue('--om-bg')).toBe('');
  expect(html.dataset).not.toHaveProperty('palette');
  press('Undo');
  expect(html.style.getPropertyValue('--om-bg')).toBe('#e0f0ff');
  [...document.querySelectorAll<HTMLElement>('.om-theme-name')].find((name) => name.textContent === 'Nord')!.closest('button')!.click();
  expect(html.dataset['palette']).toBe('nord');
  expect(html.style.getPropertyValue('--om-bg')).toBe('');
});

it('changes the look from the settings', () => {
  shell.run('settings');
  press('Liquid Glass');
  expect(document.documentElement.dataset['look']).toBe('glass');
  press('OneMark');
  expect(document.documentElement.dataset['look']).toBe('standard');
});

it('the library has one tab stop, and letters, Home and End find a row', () => {
  const nav = root.querySelector<HTMLElement>('.om-nav-list')!;
  const key = (name: string): void => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  const here = (): string | undefined => document.activeElement?.textContent ?? undefined;
  const stops = (): Element[] => [...nav.querySelectorAll('.om-nav-row, .om-nav-chevron')].filter((b) => (b as HTMLElement).tabIndex === 0);
  expect(stops()).toHaveLength(1);
  (stops()[0] as HTMLElement).focus();
  key('End');
  expect(here()).toContain('work');
  expect(stops()).toEqual([document.activeElement]);
  key('Home');
  expect(here()).toContain('All notes');
  key('q');
  expect(here()).toBe('Quick Notes');
});

it('the open groups and the width stay after a new start', async () => {
  press('Show folders');
  const edge = root.querySelector<HTMLElement>('[role="separator"]')!;
  edge.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  expect(edge.getAttribute('aria-valuenow')).toBe('236');
  await shell.destroy();
  await start();
  expect(root.querySelector('[aria-label="Show folders"]')?.getAttribute('aria-expanded')).toBe('false');
  expect(root.style.getPropertyValue('--om-nav-width')).toBe('236px');
});
