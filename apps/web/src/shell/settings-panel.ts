/** The settings dialog. A change applies at once. */
import { el, segmented } from './dom.js';
import { showDialog } from './overlays.js';
import type { OwnThemes } from './own-themes.js';
import { fontFamily, nextTextSize, PALETTES, type Settings } from './settings.js';

export interface SettingsHooks {
  onChange(change: Partial<Settings>): void;
  themes: OwnThemes;
  onThemes(): void;
  onPlugins?: (() => void) | undefined;
  /** The device can write what the user says. */
  hasVoice: boolean;
}

/** Languages that the speech services of Apple, Google and Microsoft share. */
const LANGUAGES = [
  'ar-EG', 'ar-SA', 'de-DE', 'en-GB', 'en-US', 'es-ES', 'es-MX', 'fr-FR', 'hi-IN', 'id-ID', 'it-IT', 'ja-JP',
  'ko-KR', 'nl-NL', 'pl-PL', 'pt-BR', 'ru-RU', 'sv-SE', 'tr-TR', 'uk-UA', 'zh-CN',
];

/**
 * True when the browser finds a font with this name: a text in it is
 * as wide with one fallback as with another. Undefined when the browser cannot measure.
 */
function hasFont(name: string): boolean | undefined {
  const pen = document.createElement('canvas').getContext?.('2d');
  if (!pen) return undefined;
  const width = (family: string): number => {
    pen.font = `72px ${family}`;
    return pen.measureText('mmmmmmmmmmlliWQ@#').width;
  };
  const wanted = fontFamily(name).split(',')[0] as string;
  return ['monospace', 'serif'].some((other) => width(`${wanted}, ${other}`) !== width(other));
}

export function openSettingsPanel(current: Settings, hooks: SettingsHooks): void {
  const { onChange, themes, onThemes, onPlugins } = hooks;
  if (document.querySelector('.om-settings[open]')) return;

  function choice<K extends 'theme' | 'look' | 'lineHeight' | 'paragraphs' | 'width' | 'editor' | 'liveStyle'>(
    key: K,
    label: string,
    options: ReadonlyArray<{ value: Settings[K] & string; label: string }>,
  ): HTMLElement {
    const control = segmented(label, options, (value) => {
      control.set(value);
      onChange({ [key]: value });
    });
    control.set(current[key]);
    return el('div', 'om-settings-row', el('span', '', label), control.el);
  }

  function toggle(key: 'spellcheck' | 'typewriter' | 'suggest', label: string): HTMLElement {
    const box = el('input');
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.checked = current[key];
    box.addEventListener('change', () => onChange({ [key]: box.checked }));
    return el('label', 'om-settings-row', el('span', '', label), box);
  }

  function option(value: string, label: string): HTMLOptionElement {
    const node = el('option', '', label);
    node.value = value;
    return node;
  }

  function palette(): HTMLElement {
    const select = el('select', 'om-input', ...Object.entries(PALETTES).map(([value, label]) => option(value, label)));
    const own = themes.all();
    if (own.length > 0) {
      const group = el('optgroup', '', ...own.map(({ id, name }) => option(`own:${id}`, name)));
      group.label = 'My themes';
      select.append(group);
    }
    select.value = current.palette;
    select.addEventListener('change', () => onChange({ palette: select.value }));
    return el('label', 'om-settings-row', el('span', '', 'Colours'), select);
  }

  function language(): HTMLElement {
    const names = new Intl.DisplayNames(undefined, { type: 'language' });
    const select = el('select', 'om-input', option('', 'Same as this device'), ...LANGUAGES.map((code) => option(code, names.of(code) ?? code)));
    select.value = current.voiceLanguage;
    select.addEventListener('change', () => onChange({ voiceLanguage: select.value }));
    return el('label', 'om-settings-row', el('span', '', 'Language of your voice'), select);
  }

  /** Three fonts that are on every device, or one by its name. */
  function fonts(): HTMLElement[] {
    const input = el('input', 'om-input');
    input.type = 'text';
    input.value = current.fontName;
    input.placeholder = 'For example Georgia';
    input.spellcheck = false;
    input.setAttribute('autocorrect', 'off');
    const hint = el('small', '');
    hint.setAttribute('role', 'status');
    const row = el('label', 'om-settings-row', el('span', '', 'Name of the font', hint), input);
    const check = (): void => {
      const isMissing = input.value.trim() !== '' && hasFont(input.value) === false;
      hint.textContent = isMissing ? 'OneMark does not find this font on this device.' : '';
    };
    const control = segmented(
      'Text font',
      [
        { value: 'system', label: 'Sans' },
        { value: 'serif', label: 'Serif' },
        { value: 'mono', label: 'Mono' },
        { value: 'custom', label: 'Other' },
      ],
      (value) => {
        control.set(value);
        row.hidden = value !== 'custom';
        onChange({ font: value as Settings['font'] });
        if (value === 'custom') input.focus();
      },
    );
    control.set(current.font);
    row.hidden = current.font !== 'custom';
    input.addEventListener('input', () => {
      check();
      onChange({ fontName: input.value.trim().slice(0, 100) });
    });
    check();
    return [el('div', 'om-settings-row', el('span', '', 'Text font'), control.el), row];
  }

  function sizes(): HTMLElement {
    let size = current.textSize;
    const shown = el('output', 'om-size', size);
    const button = (text: string, label: string, step: 1 | -1): HTMLButtonElement => {
      const node = el('button', 'om-button', text);
      node.type = 'button';
      node.setAttribute('aria-label', label);
      node.addEventListener('click', () => {
        size = nextTextSize(size, step);
        shown.textContent = size;
        onChange({ textSize: size });
      });
      return node;
    };
    const control = el('div', 'om-size-control', button('−', 'Smaller text', -1), shown, button('+', 'Bigger text', 1));
    return el('div', 'om-settings-row', el('span', '', 'Text size'), control);
  }

  /** Another dialog takes the place of this one. */
  function openerRow(label: string, action: string, name: string, open: () => void): HTMLElement {
    const button = el('button', 'om-button', action);
    button.type = 'button';
    button.setAttribute('aria-label', name);
    button.addEventListener('click', () => {
      form.closest('dialog')?.close();
      open();
    });
    return el('div', 'om-settings-row', el('span', '', label), button);
  }

  function part(title: string, ...rows: HTMLElement[]): HTMLElement {
    return el('section', 'om-settings-part', el('h3', '', title), ...rows);
  }

  const done = el('button', 'om-button om-button--primary', 'Done');
  done.type = 'submit';
  const form = el(
    'form',
    'om-dialog-form',
    el('h2', '', 'Settings'),
    part(
      'Look',
      choice('theme', 'Theme', [
        { value: 'system', label: 'System' },
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
      ]),
      choice('look', 'Style', [
        { value: 'standard', label: 'OneMark' },
        { value: 'glass', label: 'Liquid Glass' },
        { value: 'material', label: 'Material 3' },
      ]),
      palette(),
      openerRow('Your own colours', 'Themes…', 'Manage themes', onThemes),
    ),
    part(
      'Text',
      ...fonts(),
      sizes(),
      choice('lineHeight', 'Line height', [
        { value: 'tight', label: 'Tight' },
        { value: 'normal', label: 'Normal' },
        { value: 'loose', label: 'Loose' },
      ]),
      choice('paragraphs', 'Space between paragraphs', [
        { value: 'small', label: 'Small' },
        { value: 'medium', label: 'Medium' },
        { value: 'large', label: 'Large' },
      ]),
      choice('width', 'Text width', [
        { value: 'comfortable', label: 'Comfortable' },
        { value: 'wide', label: 'Wide' },
      ]),
    ),
    part(
      'Writing',
      choice('editor', 'Edit opens', [
        { value: 'live', label: 'The finished page' },
        { value: 'source', label: 'Plain Markdown' },
        { value: 'split', label: 'Side by side' },
      ]),
      choice('liveStyle', 'Live editor shows Markdown for', [
        { value: 'element', label: 'The word' },
        { value: 'block', label: 'The line' },
      ]),
      toggle('spellcheck', 'Check spelling'),
      toggle('suggest', 'Suggest words (Tab accepts)'),
      toggle('typewriter', 'Typewriter mode'),
      ...(hooks.hasVoice ? [language()] : []),
    ),
    ...(onPlugins ? [part('More', openerRow('Plugins', 'Manage…', 'Manage plugins', onPlugins))] : []),
    el('div', 'om-dialog-actions', done),
  );
  form.method = 'dialog';
  showDialog(form, 'om-settings');
}
