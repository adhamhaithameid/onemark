// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

import type { PluginInfo, Plugins, SettingRow } from '../src/plugins/plugin-host.js';
import { openPluginsPanel } from '../src/shell/plugins-panel.js';

// jsdom has the element, but not its methods.
HTMLDialogElement.prototype.showModal ??= function show(this: HTMLDialogElement) { this.open = true; };
HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement, value = '') {
  this.returnValue = value;
  this.dispatchEvent(new Event('close'));
};

const base: PluginInfo = {
  manifest: { id: 'x', name: 'Sorter', version: '1.2', author: 'Someone', description: '<b>Sorts</b>' },
  isOn: false, grants: ['read'], ignored: [], hasSettings: false,
};
let infos: PluginInfo[];
const set = vi.fn();
const close = vi.fn();
let show: (rows: SettingRow[]) => void;
const plugins = {
  list: () => infos,
  add: vi.fn(async () => undefined), turnOn: vi.fn(async () => undefined), turnOff: vi.fn(async () => undefined), remove: vi.fn(async () => undefined),
  settings: (_id: string, next: typeof show) => ((show = next), { set, close }),
} as unknown as Plugins;
const text = (): string => document.querySelector('.om-plugins')?.textContent ?? '';
const button = (label: string): HTMLButtonElement => [...document.querySelectorAll('button')].filter((b) => b.textContent === label).at(-1)!;
const flip = (on: boolean): void => {
  const box = document.querySelector<HTMLInputElement>('.om-plugin input')!;
  box.checked = on;
  box.dispatchEvent(new Event('change'));
};
beforeEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  infos = [base];
});

it('says what a plugin may do before it turns on', async () => {
  openPluginsPanel(plugins);
  expect(text()).toContain('<b>Sorts</b>'); // as text
  flip(true);
  const question = document.querySelector('dialog:last-of-type')!.textContent;
  expect(question).toContain('Turn on Sorter in this library?');
  expect(question).toContain('change the open note when you run its command; read all your notes');
  document.querySelector<HTMLDialogElement>('dialog:last-of-type')!.close('ok');
  await vi.waitFor(() => expect(plugins.turnOn).toHaveBeenCalledWith('x'));
});

it('stays off when the user says no', async () => {
  openPluginsPanel(plugins);
  flip(true);
  document.querySelector<HTMLDialogElement>('dialog:last-of-type')!.close('');
  await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('.om-plugin input')!.checked).toBe(false));
  expect(plugins.turnOn).not.toHaveBeenCalled();
});

it('shows the state, and turns off and removes', async () => {
  const panel = openPluginsPanel(plugins);
  infos = [{ ...base, isOn: true, problem: 'it broke', ignored: ['the status bar'] }];
  document.querySelector<HTMLElement>('.om-plugin input')!.focus();
  panel.refresh();
  expect(document.activeElement).toBe(document.querySelector('.om-plugin input'));
  expect(text()).toContain('Stopped: it broke');
  expect(text()).toContain('Does not work here: the status bar.');
  flip(false);
  expect(plugins.turnOff).toHaveBeenCalledWith('x');
  button('Remove…').click();
  document.querySelector<HTMLDialogElement>('dialog:last-of-type')!.close('ok');
  await vi.waitFor(() => expect(plugins.remove).toHaveBeenCalledWith('x'));
  infos = [];
  panel.refresh();
  expect(text()).toContain('No plugins yet.');
});

it('adds the files that the user chose', async () => {
  openPluginsPanel(plugins);
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
  const files = [new File(['{}'], 'manifest.json')];
  Object.defineProperty(input, 'files', { value: files });
  Object.defineProperty(input, 'value', { value: '', writable: true });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(plugins.add).toHaveBeenCalledWith(files));
});

it('shows each kind of setting and sends its value', () => {
  infos = [{ ...base, isOn: true, hasSettings: true }];
  openPluginsPanel(plugins);
  button('Settings…').click();
  const control = { label: '', placeholder: '', options: [], limits: [] };
  const row = (id: number, kind: 'text' | 'textarea' | 'toggle' | 'dropdown' | 'slider' | 'button', value: string | number | boolean, more = {}): SettingRow => ({
    kind: 'setting', text: kind, detail: id === 0 ? 'Help' : '', controls: [{ ...control, id, kind, value, ...more }],
  });
  show([
    { kind: 'heading', text: 'Title', detail: '', controls: [] },
    { kind: 'text', text: 'Words', detail: '', controls: [] },
    row(0, 'text', 'a'), row(1, 'textarea', 'b'), row(2, 'toggle', true),
    row(3, 'dropdown', 'y', { options: [['x', 'X'], ['y', 'Y']] }), row(4, 'slider', 3, { limits: [0, 10, 1] }), row(5, 'button', '', { label: 'Go' }),
    { ...row(6, 'dropdown', '', { options: [['x', 'X']] }), text: 'unset' },
  ]);
  const dialog = document.querySelector<HTMLDialogElement>('dialog:last-of-type')!;
  const at = <T extends HTMLElement>(label: string): T => dialog.querySelector<T>(`[aria-label="${label}"]`)!;
  const enter = (label: string, value: string, event: string): void => {
    at<HTMLInputElement>(label).value = value;
    at(label).dispatchEvent(new Event(event));
  };
  expect([at<HTMLInputElement>('toggle').checked, at<HTMLSelectElement>('dropdown').value, at<HTMLInputElement>('slider').value]).toEqual([true, 'y', '3']);
  expect(at<HTMLSelectElement>('unset').value).toBe('x');
  enter('text', 'A', 'input');
  enter('textarea', 'B', 'input');
  at('toggle').click();
  enter('dropdown', 'x', 'change');
  enter('slider', '7', 'change');
  button('Go').click();
  expect(set.mock.calls).toEqual([[0, 'A'], [1, 'B'], [2, false], [3, 'x'], [4, 7], [5, null]]);
  dialog.close();
});
