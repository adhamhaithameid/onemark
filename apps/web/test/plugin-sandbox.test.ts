/** The box around a plugin, with the real engine: what gets in, what gets out, and what never does. */
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createSandbox, type Sandbox } from '../src/plugins/sandbox.js';

type Message = Record<string, unknown> & { type: string };
let quickjs: QuickJSWASMModule;
const boxes: Sandbox[] = [];
beforeAll(async () => {
  quickjs = await newQuickJSWASMModuleFromVariant(variant);
});
afterEach(() => boxes.splice(0).forEach((box) => box.destroy()));

const FILES = { files: [{ path: 'a.md', size: 1, modifiedAt: 1 }, { path: 'Work/b.md', size: 2, modifiedAt: 2 }], folders: ['Work'] };

/** Starts a plugin from the body of its `onload`. */
async function plugin(onload: string, more: { code?: string; data?: string; turnMs?: number; answer?: (m: Message) => object } = {}) {
  const messages: Message[] = [];
  const crashes: string[] = [];
  const box: Sandbox = createSandbox(quickjs, {
    turnMs: more.turnMs ?? 5000,
    onCrash: (reason) => crashes.push(reason),
    send(json) {
      const message = JSON.parse(json) as Message;
      messages.push(message);
      if (message.type === 'call') queueMicrotask(() => tell({ type: 'reply', id: message['id'], ...(more.answer?.(message) ?? { value: null }) }));
    },
  });
  boxes.push(box);
  const tell = (message: object): void => box.receive(JSON.stringify(message));
  const code =
    more.code ??
    `const o = require('obsidian'); module.exports = class extends o.Plugin { async onload() { const plugin = this; ${onload} } };`;
  tell({ type: 'start', manifest: { id: 'x', name: 'X' }, code, data: more.data ?? null, files: FILES });
  const of = (type: string): Message[] => messages.filter((message) => message.type === type);
  const run = (id: string, text?: string, ranges: number[][] = [[0, 0]]): void =>
    tell({ type: 'run', id, note: text === undefined ? undefined : { path: 'a.md', session: 1, text, ranges } });
  return { tell, run, of, messages, crashes };
}
const command = (body: string): string => `this.addCommand({ id: 'c', name: 'C', editorCallback: async (editor, view) => { ${body} } });`;
/** Runs one editor command, and gives the text and the selections after it. */
async function edited(body: string, text: string, ranges?: number[][]): Promise<{ text: unknown; ranges: unknown }> {
  const it = await plugin(command(body));
  it.run('c', text, ranges);
  await vi.waitFor(() => expect([...it.of('edit'), ...it.of('error')].length).toBeGreaterThan(0));
  expect(it.of('error')).toEqual([]);
  const last = it.of('edit').at(-1) as Message;
  return { text: last['text'], ranges: last['ranges'] };
}

describe('the box', () => {
  it('has no page, no network and no way to the engine outside', async () => {
    const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'postMessage', 'indexedDB', 'localStorage', 'process', 'Worker', 'navigator', 'caches'];
    const { of } = await plugin(`new o.Notice(${JSON.stringify(names)}.filter((n) => typeof globalThis[n] !== 'undefined').join() || 'none');`);
    expect(of('notice')[0]?.['text']).toBe('none');
  });

  it('gives a way out through no constructor', async () => {
    const { of } = await plugin(`new o.Notice(String([o.Plugin, plugin.app.vault.read, setTimeout].map((f) => {
      try { return typeof f.constructor('return typeof fetch + typeof document.cookie')(); } catch (e) { return 'error'; }
    })) + (() => {}).constructor('return typeof fetch')());`);
    expect(of('notice')[0]?.['text']).toBe('string,string,stringundefined');
  });

  it('refuses the network with a reason', async () => {
    const { of } = await plugin(`await o.requestUrl('https://example.com');`);
    expect(of('failed')[0]?.['message']).toContain('no access to the network');
  });

  it.each([
    ['a loop', 'for (;;) {}'],
    ['a loop that catches its end', 'for (;;) { try { for (;;) {} } catch {} }'],
    ['promises without an end', 'const again = () => Promise.resolve().then(again); again();'],
    ['a slow pattern', "/^(a+)+$/.test('a'.repeat(40) + 'b');"],
  ])('stops %s', async (_name, code) => {
    const { crashes } = await plugin(code, { turnMs: 200 });
    expect(crashes).toEqual(['it worked too long without a pause']);
  });

  it('stops a loop that starts after a pause', async () => {
    const { crashes } = await plugin(`setTimeout(() => { for (;;) {} }, 5);`, { turnMs: 200 });
    await vi.waitFor(() => expect(crashes).toHaveLength(1));
  });

  it('limits the memory', async () => {
    const { of, crashes } = await plugin(`const all = []; for (;;) all.push('x'.repeat(1e6) + all.length);`);
    expect(crashes.length + of('failed').length).toBe(1);
  });

  it('limits deep calls and timers', async () => {
    const deep = await plugin(`const f = () => f() + 1; f();`);
    expect(deep.crashes.length + deep.of('failed').length).toBe(1);
    const timers = await plugin(`for (let i = 0; i < 1000; i++) setTimeout(() => {}, 1e6);`);
    expect(timers.of('failed')[0]?.['message']).toContain('too many timers');
  });

  it('does nothing after the end', async () => {
    const it = await plugin(`setInterval(() => new o.Notice('tick'), 4);`);
    await vi.waitFor(() => expect(it.of('notice').length).toBeGreaterThan(1));
    boxes[0]?.destroy();
    const count = it.of('notice').length;
    it.run('c');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(it.of('notice')).toHaveLength(count);
  });
});

describe('start', () => {
  it('names the commands, the settings and what it cannot do', async () => {
    const { of } = await plugin(`
      this.addCommand({ id: 'one', name: 'One', callback() {} });
      this.addRibbonIcon('dice', 'Two', () => {});
      this.addSettingTab(new o.PluginSettingTab(this.app, this));
      this.registerView('v', () => {});
      this.registerMarkdownPostProcessor(() => {});`);
    expect(of('started')).toEqual([{
      type: 'started',
      commands: [{ id: 'one', name: 'One' }, { id: 'ribbon:Two', name: 'Two' }],
      hasSettings: true,
      ignored: ['panes of its own', 'changes to the Read view'],
    }]);
  });

  it.each([
    ['a syntax error', 'const = 1', ''],
    ['no plugin', 'module.exports = 1', 'main.js holds no plugin'],
    ['a module of Node', "require('fs')", 'it needs "fs"'],
    ['an unknown function', "require('obsidian').loadPdfJs()", 'loadPdfJs'],
  ])('says why: %s', async (_name, code, reason) => {
    const { of } = await plugin('', { code });
    expect(of('failed')[0]?.['message']).toContain(reason);
  });

  it('names what the plugin looked for in vain', async () => {
    const { of } = await plugin(`this.app.vault.adapter.exists('x');`);
    expect(of('failed')[0]?.['message']).toContain('OneMark does not have: vault.adapter');
  });

  it('runs code for old engines and code with CodeMirror', async () => {
    const { of } = await plugin('', {
      code: `
        var o = require('obsidian'), view = require('@codemirror/view');
        var field = view.ViewPlugin.fromClass(class extends view.WidgetType {}).of([1]);
        function P() { return o.Plugin.apply(this, arguments) || this; }
        Object.setPrototypeOf(P, o.Plugin);
        P.prototype = Object.create(o.Plugin.prototype, { constructor: { value: P } });
        P.prototype.onload = function () { this.registerEditorExtension(field); this.registerEditorSuggest(new o.EditorSuggest(this.app)); this.addCommand({ id: 'a', name: this.manifest.name, callback: function () {} }); };
        exports.default = P;`,
    });
    expect(of('failed')).toEqual([]);
    expect(of('started')[0]?.['commands']).toEqual([{ id: 'a', name: 'X' }]);
  });

  it('loads and saves its data', async () => {
    const { of } = await plugin(`const d = await this.loadData(); d.n++; await this.saveData(d); new o.Notice(String((await this.loadData()).n));`, { data: '{"n":1}' });
    await vi.waitFor(() => expect(of('notice')[0]?.['text']).toBe('2'));
    expect(of('call')[0]).toMatchObject({ method: 'saveData', args: ['{"n":2}'] });
  });
});

describe('the editor', () => {
  it('changes the selection', async () => {
    expect(await edited('editor.replaceSelection(editor.getSelection().toUpperCase())', 'one two', [[4, 7]])).toEqual({ text: 'one TWO', ranges: [[7, 7]] });
  });
  it('changes each of many selections', async () => {
    expect(await edited(`editor.replaceSelection('__')`, 'a b c', [[0, 1], [4, 5]])).toEqual({ text: '__ b __', ranges: [[2, 2], [7, 7]] });
  });
  it('knows lines and places', async () => {
    const body = `
      const end = { line: editor.lastLine(), ch: editor.getLine(editor.lastLine()).length };
      editor.replaceRange('!', end);
      editor.setLine(0, 'first ' + editor.lineCount() + editor.posToOffset({ line: 1, ch: 1 }) + JSON.stringify(editor.offsetToPos(4)));
      editor.setCursor({ line: 1, ch: 0 });`;
    expect(await edited(body, 'one\ntwo')).toEqual({ text: 'first 25{"line":1,"ch":0}\ntwo!', ranges: [[26, 26]] });
  });
  it('makes several changes against the same text', async () => {
    const body = `editor.transaction({ changes: [{ from: { line: 0, ch: 0 }, text: '- ' }, { from: { line: 1, ch: 0 }, text: '- ' }], selection: { from: { line: 1, ch: 2 } } });`;
    expect(await edited(body, 'a\nb')).toEqual({ text: '- a\n- b', ranges: [[6, 6]] });
  });
  it('works line by line and word by word', async () => {
    const body = `
      editor.processLines((i, line) => line.length, (i, line, n) => n > 1 ? { from: { line: i, ch: 0 }, to: { line: i, ch: n }, text: String(n) } : undefined);
      const word = editor.wordAt({ line: 1, ch: 1 });
      editor.setSelection(word.from, word.to);
      editor.replaceSelection('W');`;
    expect((await edited(body, 'long\nx é')).text).toBe('4\nW');
  });
  it('sends work that ends later too', async () => {
    const it = await plugin(command(`await new Promise((r) => setTimeout(r, 5)); view.sourceMode.cmEditor.setValue(view.file.path + view.getViewType());`));
    it.run('c', '');
    await vi.waitFor(() => expect(it.of('edit')[0]?.['text']).toBe('a.mdmarkdown'));
  });
  it('says when a command cannot run', async () => {
    const it = await plugin(`${command('')}
      this.addCommand({ id: 'check', name: '', checkCallback: (isCheck) => isCheck ? !!this.app.workspace.getActiveViewOfType(o.MarkdownView) : void new o.Notice('ran') });
      this.addCommand({ id: 'bad', name: '', callback: () => this.app.vault.nothing() });`);
    it.run('c');
    it.run('check');
    expect(it.of('unavailable').map((m) => m['reason'])).toEqual(['note', 'now']);
    it.run('check', 'x');
    expect(it.of('notice')).toHaveLength(1);
    it.run('bad');
    await vi.waitFor(() => expect(it.of('error')[0]?.['message']).toContain('vault.nothing'));
  });
});

describe('the notes', () => {
  it('lists files and folders', async () => {
    const { of } = await plugin(`
      const { vault } = this.app;
      const b = vault.getAbstractFileByPath('Work/b.md');
      new o.Notice(JSON.stringify([vault.getMarkdownFiles().length, b.basename, b.extension, b.parent.path, b instanceof o.TFile,
        vault.getRoot().children.map((c) => c.path), vault.getAbstractFileByPath('no'), o.normalizePath('/x//y/')]));`);
    expect(JSON.parse(of('notice')[0]?.['text'] as string)).toEqual([2, 'b', 'md', 'Work', true, ['Work', 'a.md'], null, 'x/y']);
  });
  it('changes a note against the text that it read', async () => {
    const { of } = await plugin(`
      const a = this.app.vault.getFileByPath('a.md');
      await this.app.vault.process(a, (t) => t + '!');
      await this.app.vault.append(a, '?');`, { answer: (m) => ({ value: m['method'] === 'read' ? 'old' : null }) });
    await vi.waitFor(() => expect(of('started')).toHaveLength(1));
    expect(of('call').filter((m) => m['method'] === 'write').map((m) => m['args'])).toEqual([['a.md', 'old!', 'old'], ['a.md', 'old?', 'old']]);
  });
  it('gets the refusal as an error', async () => {
    const { of } = await plugin(`try { await this.app.vault.read('a.md'); } catch (e) { new o.Notice(e.message); }`, { answer: () => ({ error: 'no' }) });
    await vi.waitFor(() => expect(of('notice')[0]?.['text']).toBe('no'));
  });
  it('hears what changes', async () => {
    const it = await plugin(`
      for (const name of ['create', 'modify', 'delete']) this.registerEvent(this.app.vault.on(name, (file) => new o.Notice(name + ' ' + file.path)));
      this.registerEvent(this.app.workspace.on('file-open', (file) => new o.Notice('open ' + file.path)));`);
    it.tell({ type: 'files', list: { files: [{ path: 'a.md', size: 9, modifiedAt: 9 }, { path: 'c.md', size: 1, modifiedAt: 1 }], folders: [] } });
    it.tell({ type: 'opened', path: 'c.md' });
    expect(it.of('notice').map((m) => m['text'])).toEqual(['modify a.md', 'create c.md', 'delete Work/b.md', 'open c.md']);
  });
});

describe('settings and lists', () => {
  it('shows the settings and takes the answers', async () => {
    const it = await plugin(`
      let on = false;
      const tab = new o.PluginSettingTab(this.app, this);
      tab.display = () => {
        const box = tab.containerEl;
        box.empty();
        box.createEl('h2', { text: 'Title' });
        box.createEl('p', { text: 'Words' });
        new o.Setting(box).setName('On').setDesc('What it does').addToggle((t) => t.setValue(on).onChange((v) => { on = v; new o.Notice(String(v)); }));
        new o.Setting(box).setName('Pick').addDropdown((d) => d.addOption('a', 'A').addOptions({ b: 'B' }).setValue('b'))
          .addButton((b) => b.setButtonText('Again').onClick(() => { on = true; tab.display(); }));
      };
      this.addSettingTab(tab);`);
    it.tell({ type: 'open-settings' });
    const rows = it.of('settings')[0]?.['rows'] as Array<Record<string, unknown>>;
    expect(rows.map((row) => [row['kind'], row['text']])).toEqual([['heading', 'Title'], ['text', 'Words'], ['setting', 'On'], ['setting', 'Pick']]);
    expect(rows[3]?.['controls']).toMatchObject([{ id: 1, kind: 'dropdown', value: 'b', options: [['a', 'A'], ['b', 'B']] }, { id: 2, kind: 'button', label: 'Again' }]);
    // The page shows the new value already, so nothing comes back.
    it.tell({ type: 'set', control: 0, value: true });
    expect(it.of('notice')[0]?.['text']).toBe('true');
    it.tell({ type: 'set', control: 0, value: false });
    expect(it.of('settings')).toHaveLength(1);
    // The plugin draws its page again with another value: that does come back.
    it.tell({ type: 'set', control: 2, value: null });
    expect(it.of('settings')).toHaveLength(2);
    it.tell({ type: 'close-settings' });
  });

  it('offers a list and hears the choice', async () => {
    const it = await plugin(`
      class List extends o.FuzzySuggestModal { getItems() { return ['apple', 'pear', 'grape']; } getItemText(x) { return x; } onChooseItem(x) { new o.Notice(x); } }
      this.addCommand({ id: 'c', name: 'C', callback: () => { const l = new List(this.app); l.setPlaceholder('Fruit'); l.open(); } });`);
    it.run('c');
    expect(it.of('list')).toEqual([{ type: 'list', placeholder: 'Fruit' }]);
    it.tell({ type: 'find', id: 7, text: 'ap' });
    await vi.waitFor(() => expect(it.of('found')).toEqual([{ type: 'found', id: 7, labels: ['apple', 'grape'] }]));
    it.tell({ type: 'choose', index: 1 });
    expect(it.of('notice')[0]?.['text']).toBe('grape');
  });

  it('waits before it runs a call that comes often', async () => {
    const { of } = await plugin(`let n = 0; const d = o.debounce(() => new o.Notice('n' + n), 5); for (; n < 3; n++) d();`);
    await vi.waitFor(() => expect(of('notice').map((m) => m['text'])).toEqual(['n3']));
  });
});
