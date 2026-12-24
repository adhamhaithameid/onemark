/** The page's side: rights, paths, questions, and one plugin's whole life. */
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPlugins, type PageEvents, type PluginApp, type Plugins, type PluginWorker, type SettingRow } from '../src/plugins/plugin-host.js';
import { isSafePath, parseManifest, readPlugin, wantedGrants, type StoredPlugin } from '../src/plugins/plugin-files.js';
import { createSandbox } from '../src/plugins/sandbox.js';

let quickjs: QuickJSWASMModule;
beforeAll(async () => {
  quickjs = await newQuickJSWASMModuleFromVariant(variant);
});

/** The worker without its thread, and with the real box. */
function boxWorker(): PluginWorker {
  const worker: PluginWorker = { onmessage: null, onerror: null, postMessage: (json) => queueMicrotask(() => box.receive(json)), terminate: () => box.destroy() };
  const send = (json: string): void => worker.onmessage?.({ data: json } as MessageEvent<string>);
  const box = createSandbox(quickjs, { send, onCrash: (message) => send(JSON.stringify({ type: 'crashed', message })) });
  return worker;
}
/** A worker that the test speaks for: what a plugin out of its box could send. */
function rawWorker() {
  const told: Array<Record<string, unknown>> = [];
  const worker: PluginWorker = { onmessage: null, onerror: null, postMessage: (json) => void told.push(JSON.parse(json)), terminate: vi.fn() };
  const say = (message: unknown): void => worker.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) } as MessageEvent<string>);
  return { worker, told, say };
}

let notes: Record<string, string>;
let saved: StoredPlugin[];
let said: string[];
let open: string | undefined;
let allow: boolean;
let asked: string[];
let sites: string[];
let plugins: Plugins | undefined;
let shownWindow: { title: string; on: PageEvents; rows: SettingRow[]; isOpen: boolean } | undefined;
let palette: ((text: string) => Promise<Array<{ label: string; run(): void }>>) | undefined;
beforeEach(() => {
  notes = { 'a.md': 'one', 'b.md': 'two' };
  [saved, said, asked, sites, open, allow, palette] = [[], [], [], [], 'a.md', true, undefined];
});
afterEach(() => plugins?.destroy());

const app: PluginApp = {
  files: async () => ({ files: Object.keys(notes).map((path) => ({ path, size: notes[path]!.length, modifiedAt: 1 })), folders: [] }),
  read: async (path) => notes[path] as string,
  write: async (path, text) => void (notes[path] = text),
  create: async (path, text) => ((notes[path] = text), { path, size: text.length, modifiedAt: 2 }),
  createFolder: async () => undefined,
  trash: async (path) => void delete notes[path],
  open: async (path) => void (open = path),
  note: () => (open === undefined ? undefined : { path: open, text: notes[open] as string, ranges: [[0, 0]] }),
  edit(before, text) {
    if (open !== before.path || notes[open] !== before.text) return false;
    notes[open] = text;
    return true;
  },
  newPictures: async (before, after) => (after.includes('![') && !before.includes('![') ? sites : []),
  say: (text) => void said.push(text),
  ask: async ({ title }) => (asked.push(title), allow),
  choose: (_title, find) => void (palette = find),
  window(title, on) {
    shownWindow = { title, on, rows: [], isOpen: true };
    const mine = shownWindow;
    return { title: (next) => void (mine.title = next), show: (rows) => void (mine.rows = rows), close: () => ((mine.isOpen = false), on.onClose()) };
  },
};
const create = async (start: () => PluginWorker = boxWorker, libraryId = 'lib', startMs = 20_000): Promise<Plugins> =>
  (plugins = await createPlugins({ libraryId, app, start, startMs, onChange: () => undefined, store: { load: async () => saved, save: async (next) => void (saved = structuredClone(next)) } }));
const file = (name: string, text: string): File => new File([text], name);
const files = (code: string, more: File[] = []): File[] => [file('manifest.json', '{"id":"x","name":"X"}'), file('main.js', code), ...more];
const onload = (body: string): string =>
  `const o = require('obsidian'); module.exports = class extends o.Plugin { async onload() { const { vault, workspace } = this.app; ${body} } };`;
async function started(body: string): Promise<Plugins> {
  const host = await create();
  await host.add(files(onload(`${body}; this.addCommand({ id: 'ready', name: 'Ready', callback() {} });`)));
  await host.turnOn('x');
  await vi.waitFor(() => expect(host.commands().length).toBeGreaterThan(0));
  return host;
}
const runNamed = (host: Plugins, name: string): void => host.commands().find((c) => c.label === `X: ${name}`)?.run();

describe('a plugin', () => {
  it('is off until the user turns it on, in one library only', async () => {
    const host = await create();
    await host.add(files(onload('')));
    expect(host.list()).toMatchObject([{ manifest: { id: 'x', name: 'X' }, isOn: false }]);
    await host.turnOn('x');
    expect(host.list()[0]?.isOn).toBe(true);
    host.destroy();
    expect((await create(boxWorker, 'other')).list()[0]?.isOn).toBe(false);
  });

  it('starts again with the app, and stops for good when it is removed', async () => {
    (await started('')).destroy();
    const host = await create();
    await vi.waitFor(() => expect(host.commands()).toHaveLength(1));
    await host.turnOff('x');
    expect(host.commands()).toEqual([]);
    await host.remove('x');
    expect(saved).toEqual([]);
  });

  it('changes the open note', async () => {
    const host = await started(`this.addCommand({ id: 'up', name: 'Up', editorCallback: (e) => e.setValue(e.getValue().toUpperCase()) })`);
    runNamed(host, 'Up');
    await vi.waitFor(() => expect(notes['a.md']).toBe('ONE'));
  });

  it('never writes over a note that changed while it worked', async () => {
    const host = await started(`this.addCommand({ id: 'slow', name: 'Slow', editorCallback: async (e) => { await new Promise((r) => setTimeout(r, 20)); e.setValue('mine'); } })`);
    runNamed(host, 'Slow');
    notes['a.md'] = 'typed';
    await vi.waitFor(() => expect(said.join()).toContain('the note is different now'));
    expect(notes['a.md']).toBe('typed');
  });

  it('works with other notes only after the user agreed', async () => {
    const host = await started(`
      await vault.modify(vault.getFileByPath('b.md'), 'TWO');
      await vault.create('c.md', await vault.read(vault.getFileByPath('a.md')))`);
    expect(notes).toEqual({ 'a.md': 'one', 'b.md': 'TWO', 'c.md': 'one' });
    expect(host.list()[0]?.grants).toEqual(['read', 'write']);
  });

  it('asks before it deletes', async () => {
    allow = false;
    await started(`await vault.delete(vault.getFileByPath('b.md')).catch(() => {})`);
    expect(asked).toEqual(['X wants to delete b.md']);
    expect(notes['b.md']).toBe('two');
  });

  it('asks before it shows a picture from the web', async () => {
    [allow, sites] = [false, ['evil.example']];
    const host = await started(`
      await vault.modify(vault.getFileByPath('b.md'), '![](x)').catch((e) => new o.Notice(e.message));
      await vault.create('c.md', '![](x)').catch(() => {});
      this.addCommand({ id: 'p', name: 'P', editorCallback: (e) => e.setValue('![](x)') })`);
    runNamed(host, 'P');
    await vi.waitFor(() => expect(asked).toHaveLength(3));
    expect(asked[0]).toBe('X adds a picture from evil.example');
    expect(said).toContain('X: you did not allow the picture');
    expect(notes).toEqual({ 'a.md': 'one', 'b.md': 'two' });
    allow = true;
    runNamed(host, 'P');
    await vi.waitFor(() => expect(notes['a.md']).toBe('![](x)'));
  });

  it('keeps its data, also when a new version comes, but loses its rights', async () => {
    const host = await started(`await this.saveData({ n: 1 })`);
    expect(saved[0]?.data).toBe('{"n":1}');
    await host.add(files(onload('')));
    expect(saved[0]).toMatchObject({ data: '{"n":1}', grants: {} });
    expect(host.list()[0]?.isOn).toBe(false);
  });

  it('shows settings and lists', async () => {
    const host = await started(`
      const tab = new o.PluginSettingTab(this.app, this);
      tab.display = () => void new o.Setting(tab.containerEl).setName('Word').addText((t) => t.setValue('v').onChange((v) => new o.Notice(v)));
      this.addSettingTab(tab);
      class L extends o.SuggestModal { getSuggestions(q) { return [q + 1]; } renderSuggestion(x, el) { el.setText(x); } onChooseSuggestion(x) { new o.Notice(x); } }
      this.addCommand({ id: 'l', name: 'L', callback: () => new L(this.app).open() })`);
    const shown: SettingRow[][] = [];
    const session = host.settings('x', (rows) => shown.push(rows));
    await vi.waitFor(() => expect(shown[0]).toMatchObject([{ kind: 'setting', text: 'Word', controls: [{ kind: 'text', value: 'v' }] }]));
    session.set(0, 'new');
    await vi.waitFor(() => expect(said).toEqual(['X: new']));
    session.close();
    runNamed(host, 'L');
    await vi.waitFor(() => expect(palette).toBeDefined());
    const [entry] = await palette!('q');
    expect(entry?.label).toBe('q1');
    entry?.run();
    await vi.waitFor(() => expect(said).toEqual(['X: new', 'X: q1']));
  });

  it('shows a window with fields, and takes the answer', async () => {
    const host = await started(`
      class Ask extends o.Modal {
        onOpen() {
          this.titleEl.setText('Which?');
          new o.Setting(this.contentEl).setName('Word').addText((t) => t.onChange((v) => { this.word = v; }));
          this.contentEl.createEl('button', { text: 'Go' }).addEventListener('click', () => { new o.Notice('got ' + this.word); this.close(); });
        }
        onClose() { new o.Notice('closed'); }
      }
      this.addCommand({ id: 'w', name: 'W', callback: () => new Ask(this.app).open() })`);
    runNamed(host, 'W');
    await vi.waitFor(() => expect(shownWindow?.rows).toHaveLength(2));
    expect(shownWindow?.title).toBe('X: Which?');
    shownWindow?.on.set(0, 'this');
    shownWindow?.on.set(1, null);
    await vi.waitFor(() => expect(said).toEqual(['X: got this', 'X: closed']));
    expect(shownWindow?.isOpen).toBe(false);
    // The user closes the next one: the plugin hears of it once.
    runNamed(host, 'W');
    await vi.waitFor(() => expect(shownWindow?.isOpen).toBe(true));
    shownWindow?.on.onClose();
    await vi.waitFor(() => expect(said).toHaveLength(3));
  });

  it('hears of notes only with the right to read', async () => {
    const listen = `this.registerEvent(workspace.on('file-open', (f) => new o.Notice(f.path)))`;
    const blind = await started(listen);
    blind.noteOpened('b.md');
    blind.filesChanged();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(said).toEqual([]);
    blind.destroy();
    const seeing = await started(`vault.getMarkdownFiles(); ${listen}`);
    seeing.noteOpened('b.md');
    seeing.filesChanged();
    await vi.waitFor(() => expect(said).toEqual(['X: b.md']));
  });

  it.each([
    ['a mistake', 'nonsense()', 'not defined'],
    ['a loop', 'for (;;) {}', 'too long'],
  ])('says why it stopped: %s', { timeout: 30_000 }, async (_name, body, reason) => {
    const host = await create();
    await host.add(files(onload(body)));
    await host.turnOn('x');
    await vi.waitFor(() => expect(host.list()[0]?.problem).toContain(reason), { timeout: 15_000 });
    expect(said.join()).toContain(reason);
    expect(host.commands()).toEqual([]);
  });
});

describe('a worker that lies', () => {
  async function liar(grants: Array<'read' | 'write'> = []) {
    const raw = rawWorker();
    saved = [{ manifest: { id: 'x', name: 'X', version: '', author: '', description: '' }, code: '', data: null, grants: { lib: grants } }];
    const host = await create(() => raw.worker);
    await vi.waitFor(() => expect(raw.told).toHaveLength(1));
    let id = 0;
    const call = async (method: string, ...args: unknown[]): Promise<Record<string, unknown>> => {
      raw.say({ type: 'call', id: ++id, method, args });
      const at = id;
      return vi.waitFor(() => raw.told.find((m) => m['type'] === 'reply' && m['id'] === at) ?? Promise.reject(new Error('no answer')));
    };
    return { host, call, ...raw };
  }

  it('gets nothing without a right, not even names', async () => {
    const { call, told } = await liar();
    expect(told[0]).toMatchObject({ type: 'start', files: { files: [], folders: [] } });
    for (const method of ['read', 'open', 'write', 'trash', 'create', 'createFolder', 'constructor', '']) {
      expect((await call(method, 'a.md', 'x'))['error']).toMatch(/may not/);
    }
    expect(notes).toEqual({ 'a.md': 'one', 'b.md': 'two' });
  });

  it('cannot write with the right to read', async () => {
    const { call } = await liar(['read']);
    expect((await call('read', 'a.md'))['value']).toBe('one');
    expect((await call('write', 'a.md', 'x'))['error']).toMatch(/may not change/);
  });

  it.each(['../x.md', '/etc/x.md', 'a/../../x.md', '.git/x.md', 'a\\b.md', 'C:x.md', '', 5, null, 'a//b.md', 'x\u0000.md'])('cannot create %j', async (path) => {
    const { call } = await liar(['read', 'write']);
    expect((await call('create', path, 'x'))['error']).toBeDefined();
    expect((await call('createFolder', path))['error']).toBeDefined();
  });

  it('cannot create other files, or reach files that are no notes', async () => {
    const { call } = await liar(['read', 'write']);
    expect((await call('create', 'x.html', 'x'))['error']).toMatch(/only create notes/);
    expect((await call('create', 'x.md', 5))['error']).toMatch(/needs a text/);
    expect((await call('read', '../secret'))['error']).toMatch(/does not exist/);
    expect((await call('write', 'a.md', 5))['error']).toMatch(/needs a text/);
    expect((await call('write', 'a.md', 'x', 'old'))['error']).toMatch(/changed/);
    expect((await call('format', 'a.md'))['error']).toMatch(/does not have/);
    expect((await call('saveData', 'x'.repeat(2 * 1024 * 1024)))['error']).toMatch(/too big/);
  });

  it('cannot change a note without a command of the user', async () => {
    const { say } = await liar(['read', 'write']);
    say({ type: 'edit', session: 0, text: 'x', ranges: [] });
    say({ type: 'edit', session: 1, text: 'x', ranges: [] });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(notes['a.md']).toBe('one');
  });

  it('cannot break the page with odd messages', async () => {
    const { host, say } = await liar();
    for (const odd of ['{', 'null', '5', {}, { type: 'started', commands: 5, ignored: {} }, { type: 'commands', commands: [null, { id: 1, name: {} }] }, { type: 'found' }, { type: 'rows', rows: 1 }, { type: 'rows', surface: 'window', rows: [] }]) say(odd);
    expect(host.commands()).toHaveLength(2);
    const rows: SettingRow[][] = [];
    host.settings('x', (next) => rows.push(next));
    say({ type: 'rows', surface: 'settings', rows: [null, { kind: 'setting', text: 5, controls: [null, { id: 1, kind: 'script' }, { id: 1, kind: 'text', value: {} }] }] });
    expect(rows[0]?.[1]?.controls).toMatchObject([{ id: 1, kind: 'text', value: '' }]);
  });

  it('is stopped when it never answers or does not load', async () => {
    const raw = rawWorker();
    saved = [{ manifest: { id: 'x', name: 'X', version: '', author: '', description: '' }, code: '', data: null, grants: { lib: [] } }];
    const host = await create(() => raw.worker, 'lib', 10);
    await vi.waitFor(() => expect(host.list()[0]?.problem).toContain('in time'));
    expect(raw.worker.terminate).toHaveBeenCalled();
    await host.turnOn('x');
    raw.worker.onerror?.({} as ErrorEvent);
    expect(host.list()[0]?.problem).toContain('did not start');
  });
});

describe('the files of a plugin', () => {
  it('needs both files, and valid ones', async () => {
    await expect(readPlugin([file('main.js', '')])).rejects.toThrow('together');
    await expect(readPlugin([file('manifest.json', '{'), file('main.js', '')])).rejects.toThrow('not valid');
    await expect(readPlugin(files('', [file('data.json', '{')]))).rejects.toThrow('data.json');
    expect(await readPlugin(files('code', [file('data.json', '{}')]))).toMatchObject({ code: 'code', data: '{}', grants: {} });
  });
  it.each(['{}', 'null', '{"id":"../x"}', '{"id":"__proto__"}', '{"id":5}'])('refuses the manifest %s', (text) => {
    expect(() => parseManifest(text)).toThrow('id');
  });
  it('keeps the name on one line', () => {
    expect(parseManifest('{"id":"a","name":"A\\n\\nB"}').name).toBe('A B');
    expect(parseManifest('{"id":"a"}').name).toBe('a');
  });
  it('reads the rights from the code', () => {
    expect(wantedGrants('editor.replaceSelection("")')).toEqual([]);
    expect(wantedGrants('a.vault.getMarkdownFiles()')).toEqual(['read']);
    expect(wantedGrants('this.app.vault.modify(f, t)')).toEqual(['read', 'write']);
  });
  it('allows usual paths', () => {
    expect(['Notes/2026 – März.md', 'a.md', 'x/y'].every(isSafePath)).toBe(true);
  });
});
