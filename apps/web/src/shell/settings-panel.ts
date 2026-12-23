/** The settings dialog. A change applies at once. */
import { el, segmented } from './dom.js';
import { showDialog } from './overlays.js';
import type { Settings } from './settings.js';

export function openSettingsPanel(current: Settings, onChange: (change: Partial<Settings>) => void): void {
  if (document.querySelector('.om-settings')) return;

  function choice<K extends 'theme' | 'font' | 'width' | 'editor' | 'liveStyle'>(
    key: K,
    label: string,
    options: ReadonlyArray<{ value: Settings[K] & string; label: string }>,
  ): HTMLElement {
    const control = segmented(label, options, (value) => {
      control.set(value);
      onChange({ [key]: value });
    });
    control.set(current[key] as Settings[K] & string);
    return el('div', 'om-settings-row', el('span', '', label), control.el);
  }

  const spellcheck = el('input');
  spellcheck.type = 'checkbox';
  spellcheck.setAttribute('role', 'switch');
  spellcheck.checked = current.spellcheck;
  spellcheck.addEventListener('change', () => onChange({ spellcheck: spellcheck.checked }));

  const done = el('button', 'om-button om-button--primary', 'Done');
  done.type = 'submit';
  const form = el(
    'form',
    'om-dialog-form',
    el('h2', '', 'Settings'),
    choice('theme', 'Theme', [
      { value: 'system', label: 'System' },
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
    ]),
    choice('font', 'Text font', [
      { value: 'system', label: 'Sans' },
      { value: 'serif', label: 'Serif' },
      { value: 'mono', label: 'Mono' },
    ]),
    choice('width', 'Text width', [
      { value: 'comfortable', label: 'Comfortable' },
      { value: 'wide', label: 'Wide' },
    ]),
    choice('editor', 'Editor', [
      { value: 'live', label: 'Live' },
      { value: 'source', label: 'Source' },
      { value: 'split', label: 'Split' },
    ]),
    choice('liveStyle', 'Live editor shows Markdown for', [
      { value: 'element', label: 'The word' },
      { value: 'block', label: 'The line' },
    ]),
    el('label', 'om-settings-row', el('span', '', 'Check spelling'), spellcheck),
    el('div', 'om-dialog-actions', done),
  );
  form.method = 'dialog';
  showDialog(form, 'om-settings');
}
