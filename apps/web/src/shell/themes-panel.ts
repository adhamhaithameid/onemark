/** The gallery of themes, and the dialog that makes one from three colours a side. */
import { el } from './dom.js';
import { attempt, openMenu, showDialog, toast } from './overlays.js';
import { newTheme, paintTheme, readThemeFile, writeThemeFile, type OwnTheme, type OwnThemes } from './own-themes.js';
import { PALETTES } from './settings.js';

export interface ThemesHooks {
  themes: OwnThemes;
  current(): string;
  choose(palette: string): void;
  /** Gives a file to the user. */
  give(name: string, text: string): void;
}

const SIDES = ['light', 'dark'] as const;
const PARTS = { background: 'Page', text: 'Text', accent: 'Accent' } as const;

function button(label: string, run: () => void, className = 'om-button'): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}

/** Both sides of a theme, drawn with its own colours. */
function sample(palette: string, theme?: Omit<OwnTheme, 'id'>): HTMLElement {
  const box = el('span', 'om-theme-sample');
  box.setAttribute('aria-hidden', 'true');
  for (const side of SIDES) {
    const page = el('span', 'om-theme-side', el('b', '', 'Aa'), el('i', ''), el('i', ''), el('u', ''));
    page.dataset['theme'] = side;
    if (theme) paintTheme(page, theme, side);
    else if (palette !== 'github') page.dataset['palette'] = palette;
    box.append(page);
  }
  return box;
}

export function openThemesPanel(hooks: ThemesHooks): void {
  const { themes } = hooks;
  const grid = el('div', 'om-theme-grid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Themes');

  function card(palette: string, name: string, own?: OwnTheme): HTMLElement {
    const pick = button('', () => {
      hooks.choose(palette);
      render();
      grid.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    }, 'om-theme');
    pick.setAttribute('aria-pressed', String(hooks.current() === palette));
    pick.append(sample(palette, own), el('span', 'om-theme-name', name));
    if (!own) return pick;
    const more = button('Change', () =>
      openMenu(more, [
        { label: 'Edit…', icon: 'compose', run: () => edit(own) },
        { label: 'Export…', icon: 'export', run: () => hooks.give(`${own.name.replace(/[\\/:*?"<>|]/g, '-')}.onemark-theme.json`, writeThemeFile(own)) },
        '-',
        { label: 'Delete', icon: 'trash', danger: true, run: () => remove(own) },
      ]),
    );
    more.setAttribute('aria-label', `Change ${name}`);
    return el('div', 'om-theme-own', pick, more);
  }

  function render(): void {
    grid.replaceChildren(
      ...themes.all().map((theme) => card(`own:${theme.id}`, theme.name, theme)),
      ...Object.entries(PALETTES).map(([palette, name]) => card(palette, name)),
    );
  }

  function remove(theme: OwnTheme): void {
    const wasUsed = hooks.current() === `own:${theme.id}`;
    themes.remove(theme.id);
    if (wasUsed) hooks.choose('github');
    render();
    toast(`Deleted ${theme.name}`, {
      label: 'Undo',
      run: () => {
        themes.save(theme, theme.id);
        if (wasUsed) hooks.choose(`own:${theme.id}`);
        render();
      },
    });
  }

  function edit(theme?: OwnTheme): void {
    const draft = structuredClone(theme ?? newTheme()) as Omit<OwnTheme, 'id'>;
    const preview = el('div', 'om-theme-preview', sample('', draft));
    const name = el('input', 'om-input');
    name.type = 'text';
    name.required = true;
    name.maxLength = 60;
    name.value = draft.name;
    const sides = SIDES.map((side) => {
      const rows = Object.entries(PARTS).map(([part, label]) => {
        const input = el('input', 'om-colour');
        input.type = 'color';
        input.value = draft[side][part as keyof typeof PARTS];
        input.setAttribute('aria-label', `${label}, ${side}`);
        input.addEventListener('input', () => {
          draft[side][part as keyof typeof PARTS] = input.value;
          preview.replaceChildren(sample('', draft));
        });
        return el('label', 'om-settings-row', el('span', '', label), input);
      });
      const group = el('fieldset', 'om-theme-colours', el('legend', '', side === 'light' ? 'Light' : 'Dark'), ...rows);
      return group;
    });
    const cancel = el('button', 'om-button', 'Cancel');
    cancel.formNoValidate = true;
    const save = el('button', 'om-button om-button--primary', 'Save theme');
    save.value = 'ok';
    const form = el(
      'form',
      'om-dialog-form',
      el('h2', '', theme ? 'Edit theme' : 'New theme'),
      el('label', 'om-settings-row', el('span', '', 'Name'), name),
      preview,
      el('div', 'om-theme-sides', ...sides),
      el('p', '', 'OneMark makes the other colours from these. It moves a colour a little when the text would be hard to read.'),
      el('div', 'om-dialog-actions', cancel, save),
    );
    form.method = 'dialog';
    // Enter in the name must save, not cancel.
    name.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      save.click();
    });
    const { closed } = showDialog(form, 'om-settings');
    name.select();
    void closed.then((answer) => {
      const title = name.value.trim();
      if (answer !== 'ok' || title === '') return;
      void attempt('The theme was not saved.', async () => {
        const saved = themes.save({ ...draft, name: title }, theme?.id);
        hooks.choose(`own:${saved.id}`);
        render();
      });
    });
  }

  const input = el('input');
  input.type = 'file';
  input.hidden = true;
  input.accept = '.json,application/json';
  input.setAttribute('aria-label', 'Theme file');
  input.addEventListener('change', () => {
    const [file] = input.files ?? [];
    input.value = ''; // the same file can come again
    if (!file) return;
    void attempt('The theme was not added.', async () => {
      if (file.size > 100_000) throw new Error('the file is too big for a theme');
      const saved = themes.save(readThemeFile(await file.text()));
      hooks.choose(`own:${saved.id}`);
      render();
    });
  });

  const done = el('button', 'om-button om-button--primary', 'Done');
  done.type = 'submit';
  const form = el(
    'form',
    'om-dialog-form',
    el('h2', '', 'Themes'),
    el('p', '', 'Each theme has a light and a dark side. A theme file holds colours only, so it is safe to share.'),
    grid,
    input,
    el('div', 'om-dialog-actions', button('Add a file…', () => input.click()), button('New theme…', () => edit()), done),
  );
  form.method = 'dialog';
  render();
  showDialog(form, 'om-settings om-themes');
}
