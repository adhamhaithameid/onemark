/** The dialog with the plugins: add, turn on, settings, remove. */
import type { Grant } from '../plugins/plugin-files.js';
import type { PageEvents, PluginInfo, PluginPage, Plugins, SettingControl, SettingRow } from '../plugins/plugin-host.js';
import { el } from './dom.js';
import { attempt, confirmDialog, showDialog } from './overlays.js';

const RIGHTS: Record<Grant, string> = {
  read: 'read all your notes',
  write: 'change, create and delete notes',
};
/** The right comes with every command, so the text always names it. */
const rightsOf = (grants: readonly Grant[]): string =>
  ['change the open note when you run its command', ...grants.map((grant) => RIGHTS[grant])].join('; ');

function button(label: string, run: () => void, className = 'om-button'): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}

export function openPluginsPanel(plugins: Plugins): { refresh(): void } {
  const list = el('div', 'om-plugin-list');
  const input = el('input');
  input.type = 'file';
  input.multiple = true;
  input.hidden = true;
  input.accept = '.js,.json,text/javascript,application/json';
  input.setAttribute('aria-label', 'Files of the plugin');
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.value = ''; // the same files can come again
    if (files.length > 0) void attempt('The plugin was not added.', () => plugins.add(files));
  });
  const done = el('button', 'om-button om-button--primary', 'Done');
  done.type = 'submit';
  const form = el(
    'form',
    'om-dialog-form',
    el('h2', '', 'Plugins'),
    el(
      'p',
      '',
      'Add a plugin that was made for Obsidian: choose its manifest.json and main.js together. ' +
        'A plugin runs in a closed box. It has no network and sees only what you allow. ' +
        'Plugins that draw their own views do not work here yet.',
    ),
    list,
    input,
    el('div', 'om-dialog-actions', button('Add a plugin…', () => input.click()), done),
  );
  form.method = 'dialog';
  const { dialog } = showDialog(form, 'om-settings om-plugins');

  async function turn(info: PluginInfo, box: HTMLInputElement): Promise<void> {
    const { id, name } = info.manifest;
    const isWanted = box.checked;
    const isSure =
      !isWanted ||
      (await confirmDialog({
        title: `Turn on ${name} in this library?`,
        detail: `It can ${rightsOf(info.grants)}. It has no access to the network or to other files.`,
        action: 'Turn on',
      }));
    if (!isSure) box.checked = false;
    else await attempt('The plugin did not change.', () => (isWanted ? plugins.turnOn(id) : plugins.turnOff(id)));
  }
  async function askRemove({ manifest: { id, name } }: PluginInfo): Promise<void> {
    const isSure = await confirmDialog({
      title: `Remove ${name}?`,
      detail: 'Its settings go too. Your notes stay.',
      action: 'Remove',
      danger: true,
    });
    if (isSure) await attempt('The plugin was not removed.', () => plugins.remove(id));
  }

  function rowOf(info: PluginInfo): HTMLElement {
    const { manifest, isOn, ignored, problem } = info;
    const box = el('input');
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.checked = isOn;
    box.addEventListener('change', () => void turn(info, box));
    const about = [manifest.version, manifest.author].filter(Boolean).join(' · ');
    const node = el('section', 'om-plugin', el('label', 'om-settings-row', el('strong', '', manifest.name), box));
    node.setAttribute('aria-label', manifest.name);
    if (about) node.append(el('p', 'om-plugin-about', about));
    if (manifest.description) node.append(el('p', '', manifest.description));
    if (isOn) node.append(el('p', 'om-plugin-about', `It can ${rightsOf(info.grants)}.`));
    if (problem !== undefined) node.append(el('p', 'om-plugin-problem', `Stopped: ${problem}`));
    if (ignored.length > 0) node.append(el('p', 'om-plugin-about', `Does not work here: ${ignored.join(', ')}.`));
    node.append(
      el(
        'div',
        'om-plugin-actions',
        ...(info.hasSettings ? [button('Settings…', () => openPluginSettings(plugins, info))] : []),
        button('Remove…', () => void askRemove(info)),
      ),
    );
    return node;
  }
  function refresh(): void {
    if (!dialog.isConnected) return;
    // A state can change while the keyboard is in the list.
    const at = [...list.querySelectorAll<HTMLElement>('button, input')].indexOf(document.activeElement as HTMLElement);
    const all = plugins.list();
    list.replaceChildren(...(all.length === 0 ? [el('p', 'om-plugin-about', 'No plugins yet.')] : all.map(rowOf)));
    if (at >= 0) [...list.querySelectorAll<HTMLElement>('button, input')][at]?.focus();
  }
  refresh();
  return { refresh };
}

// ── The settings of one plugin ──────────────────────────────────────────

function controlOf(control: SettingControl, label: string, set: (value: unknown) => void): HTMLElement {
  const { kind, value, options, limits } = control;
  if (kind === 'button') return button(control.label || label || 'Run', () => set(null));
  if (kind === 'dropdown') {
    const select = el('select', 'om-input');
    for (const [key, text] of options) {
      const option = el('option', '', text);
      option.value = key;
      select.append(option);
    }
    // Without a known value the first one shows, as in Obsidian.
    if (options.some(([key]) => key === String(value))) select.value = String(value);
    select.setAttribute('aria-label', label);
    select.addEventListener('change', () => set(select.value));
    return select;
  }
  if (kind === 'textarea') {
    const area = el('textarea', 'om-input');
    area.value = String(value);
    area.placeholder = control.placeholder;
    area.setAttribute('aria-label', label);
    area.addEventListener('input', () => set(area.value));
    return area;
  }
  const input = el('input', kind === 'text' ? 'om-input' : '');
  input.setAttribute('aria-label', label);
  if (kind === 'toggle') {
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.checked = value === true;
    input.addEventListener('change', () => set(input.checked));
  } else if (kind === 'slider') {
    input.type = 'range';
    [input.min, input.max, input.step] = [limits[0] ?? 0, limits[1] ?? 100, limits[2] ?? 1].map(String) as [string, string, string];
    input.value = String(value);
    input.addEventListener('change', () => set(Number(input.value)));
  } else {
    input.type = 'text';
    input.value = String(value);
    input.placeholder = control.placeholder;
    input.addEventListener('input', () => set(input.value));
  }
  return input;
}

/** A dialog that shows the rows of a plugin: its settings, or a window of it. */
export function openPluginPage(title: string, on: PageEvents): PluginPage {
  const rows = el('div', 'om-plugin-list');
  const heading = el('h2', '', title);
  const done = el('button', 'om-button', 'Close');
  done.type = 'submit';
  const form = el('form', 'om-dialog-form', heading, rows, el('div', 'om-dialog-actions', done));
  form.method = 'dialog';
  const { dialog, closed } = showDialog(form, 'om-settings');
  void closed.then(() => on.onClose());
  const draw = (row: SettingRow): HTMLElement => {
    if (row.kind === 'text') return el('p', 'om-plugin-about', row.text);
    if (row.kind === 'heading' && row.controls.length === 0) return el('h3', '', row.text);
    const words = el('span', '', row.text);
    if (row.detail) words.append(el('small', 'om-plugin-about', row.detail));
    const controls = row.controls.map((control) =>
      controlOf(control, row.text || control.label || control.placeholder || title, (value) => on.set(control.id, value)),
    );
    return el('div', 'om-settings-row', words, ...controls);
  };
  return {
    title: (text) => void (heading.textContent = text),
    show(next) {
      // The plugin can draw its rows again while the user writes in one.
      const at = [...rows.querySelectorAll<HTMLElement>('button, input, select, textarea')].indexOf(document.activeElement as HTMLElement);
      rows.replaceChildren(...next.map(draw));
      if (at >= 0) rows.querySelectorAll<HTMLElement>('button, input, select, textarea')[at]?.focus();
    },
    close: () => dialog.close(),
  };
}

function openPluginSettings(plugins: Plugins, { manifest }: PluginInfo): void {
  const page = openPluginPage(`Settings of ${manifest.name}`, {
    set: (control, value) => session.set(control, value),
    onClose: () => session.close(),
  });
  const session = plugins.settings(manifest.id, (rows) => page.show(rows));
}
