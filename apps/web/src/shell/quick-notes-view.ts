/** The board of quick notes: write one, find one by its colour, change it in its place. */
import { QUICK_COLOURS, readQuickNote, writeQuickNote, type QuickColour } from '../quick-notes.js';
import { el, iconButton, segmented, setLabel } from './dom.js';
import { openMenu, showDialog } from './overlays.js';

export interface QuickNoteFile {
  path: string;
  source: string;
  modifiedAt: number;
}

export interface QuickNotesHooks {
  read(): Promise<QuickNoteFile[]>;
  create(body: string, colour: QuickColour): Promise<QuickNoteFile | undefined>;
  /** Replaces `before`. False when the file is another one by now. */
  write(path: string, source: string, before: string): Promise<boolean>;
  remove(path: string): Promise<void>;
  open(path: string): void;
  draw(body: string, path: string): Promise<HTMLElement>;
  openLink(url: string): void;
  follow(target: string, heading?: string): void;
  /** The source with one task ticked, or null. */
  tick(source: string, position: number): Promise<string | null>;
  copy(text: string): void;
  /** Writes what the user says into a field. Without it the device has no voice. */
  dictate?: ((field: HTMLTextAreaElement) => void) | undefined;
  onClose?(): void;
}

export interface QuickNotesView {
  /** Reads the notes again: one was added or changed somewhere else. */
  refresh(): Promise<void>;
  /** Puts a text in the field for a new note. */
  compose(text: string, colour?: QuickColour): void;
  close(): void;
}

const NAMES: Record<QuickColour, string> = {
  yellow: 'Yellow',
  orange: 'Orange',
  pink: 'Pink',
  purple: 'Purple',
  blue: 'Blue',
  green: 'Green',
  grey: 'Grey',
};
const SAVE_AFTER = 500;

const swatch = (colour: QuickColour): HTMLElement => {
  const dot = el('span', 'om-quick-dot');
  dot.dataset['colour'] = colour;
  return dot;
};
/** The field is as high as its text. Without `field-sizing` it scrolls. */
function textField(label: string): HTMLTextAreaElement {
  const field = el('textarea', 'om-quick-field');
  field.dir = 'auto';
  field.setAttribute('aria-label', label);
  return field;
}

export function openQuickNotes(hooks: QuickNotesHooks, lastColour: QuickColour, onColour: (colour: QuickColour) => void): QuickNotesView {
  let notes: QuickNoteFile[] = [];
  let shown: QuickColour | 'all' = 'all';
  let order: 'new' | 'colour' = 'new';
  let newColour = lastColour;
  let words = '';
  /** Saves the card that is open for writing, and closes its field. */
  let finish: (() => Promise<void>) | undefined;

  // ── New note ────────────────────────────────────────────────────────────
  const field = textField('New quick note');
  field.placeholder = 'Write a quick note…';
  field.rows = 2;
  const composer = el('section', 'om-quick-new');
  composer.setAttribute('aria-label', 'New quick note');
  const picker = el('div', 'om-quick-colours');
  picker.setAttribute('role', 'radiogroup');
  picker.setAttribute('aria-label', 'Colour');
  const picks = QUICK_COLOURS.map((colour) => {
    const input = el('input');
    input.type = 'radio';
    input.name = 'om-quick-colour';
    input.value = colour;
    input.addEventListener('change', () => setNewColour(colour));
    const label = el('label', 'om-quick-pick', input, swatch(colour), el('span', 'om-visually-hidden', NAMES[colour]));
    label.title = NAMES[colour];
    return { input, label };
  });
  picker.append(...picks.map(({ label }) => label));
  function setNewColour(colour: QuickColour): void {
    newColour = colour;
    composer.dataset['colour'] = colour;
    for (const { input } of picks) input.checked = input.value === colour;
    onColour(colour);
  }
  const addButton = el('button', 'om-button om-button--primary', 'Add note');
  addButton.type = 'button';
  addButton.addEventListener('click', () => void add());
  /** The user wrote in the field. A text that only came with a link is not theirs yet. */
  let isTheirs = false;
  field.addEventListener('input', () => (isTheirs = true));
  field.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.isComposing) return;
    e.preventDefault();
    void add();
  });
  const { dictate } = hooks;
  composer.append(
    field,
    el('footer', '', picker, el('span', 'om-spacer'), ...(dictate ? [iconButton('mic', 'Speak', () => dictate(field))] : []), addButton),
  );
  let isAdding = false;
  async function add(): Promise<void> {
    const body = field.value;
    if (body.trim() === '' || isAdding) {
      field.focus();
      return;
    }
    isAdding = true;
    const made = await hooks.create(body, newColour).finally(() => (isAdding = false));
    if (!made) return; // it has told the user why, and the text is still here
    // The user can write on while the file is made.
    field.value = field.value.startsWith(body) ? field.value.slice(body.length) : field.value;
    notes = [made, ...notes];
    if (shown !== 'all' && shown !== newColour) shown = 'all';
    said.textContent = 'Note added';
    render();
    field.focus();
  }

  // ── Colours ─────────────────────────────────────────────────────────────
  const filters = el('div', 'om-quick-filters');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Show');
  function renderFilters(counts: Map<QuickColour, number>): void {
    const focused = [...filters.children].indexOf(document.activeElement as Element);
    const chip = (value: QuickColour | 'all', label: string, count: number): HTMLElement => {
      const button = el('button', 'om-quick-chip', ...(value === 'all' ? [] : [swatch(value)]), label, el('span', 'om-nav-count', String(count)));
      button.type = 'button';
      button.setAttribute('aria-pressed', String(shown === value));
      button.addEventListener('click', () => {
        shown = value;
        render();
      });
      return button;
    };
    filters.replaceChildren(
      chip('all', 'All', notes.length),
      ...QUICK_COLOURS.filter((colour) => counts.has(colour) || colour === shown).map((colour) => chip(colour, NAMES[colour], counts.get(colour) ?? 0)),
    );
    if (focused >= 0) (filters.children[Math.min(focused, filters.children.length - 1)] as HTMLElement).focus();
  }
  const orders = segmented<'new' | 'colour'>('Order', [{ value: 'new', label: 'Newest' }, { value: 'colour', label: 'By colour' }], (value) => {
    order = value;
    orders.set(value);
    render();
  });
  orders.set(order);

  // ── Cards ───────────────────────────────────────────────────────────────
  const cards = new Map<string, { element: HTMLElement; source: string }>();

  /** Writes a card, and says if the file still was what the card shows. */
  async function save(note: QuickNoteFile, source: string): Promise<boolean> {
    if (source === note.source) return true;
    const isWritten = await hooks.write(note.path, source, note.source);
    if (isWritten) {
      note.source = source;
      note.modifiedAt = Date.now();
    } else await refresh();
    return isWritten;
  }

  function edit(note: QuickNoteFile, element: HTMLElement): void {
    void finish?.();
    const { body } = readQuickNote(note.source);
    const input = textField('Quick note');
    input.value = body.replace(/\n$/, '');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let saving: Promise<unknown> = Promise.resolve();
    const store = (): Promise<unknown> => {
      clearTimeout(timer);
      // One after the other: each write checks the text of the last one.
      saving = saving.then(() => save(note, writeQuickNote(note.source, { colour: readQuickNote(note.source).colour, body: input.value })));
      return saving;
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => void store(), SAVE_AFTER);
    });
    const end = async (): Promise<void> => {
      if (finish !== end) return;
      finish = undefined;
      if (input.value !== body.replace(/\n$/, '')) await store();
      else await saving;
      cards.delete(note.path);
      render();
    };
    finish = end;
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' && !(e.key === 'Enter' && (e.metaKey || e.ctrlKey))) return;
      e.preventDefault(); // Escape closes the field, not the board
      e.stopPropagation();
      void end().then(() => cards.get(note.path)?.element.querySelector<HTMLElement>('.om-quick-edit')?.focus());
    });
    input.addEventListener('blur', () => {
      // Another window has the focus, or a button of this card: go on writing.
      setTimeout(() => {
        if (document.hasFocus() && !element.contains(document.activeElement)) void end();
      }, 0);
    });
    element.querySelector('.om-quick-text')!.replaceChildren(input);
    element.dataset['editing'] = 'true';
    input.focus();
  }

  function cardOf(note: QuickNoteFile): HTMLElement {
    const known = cards.get(note.path);
    if (known?.source === note.source) return known.element;
    const { colour, body } = readQuickNote(note.source);
    const text = el('div', 'om-quick-text');
    const name = (note.path.split('/').pop() as string).replace(/\.md$/i, '');
    const editButton = iconButton('compose', `Edit ${name}`, () => edit(note, element));
    editButton.classList.add('om-quick-edit');
    const colourButton = el('button', 'om-icon-button', swatch(colour));
    colourButton.type = 'button';
    setLabel(colourButton, `Colour: ${NAMES[colour]}`);
    colourButton.addEventListener('click', () =>
      openMenu(
        colourButton,
        QUICK_COLOURS.map((next) => ({
          label: NAMES[next],
          checked: next === colour,
          run: () =>
            void (async () => {
              await finish?.();
              await save(note, writeQuickNote(note.source, { ...readQuickNote(note.source), colour: next }));
              render();
              cards.get(note.path)?.element.querySelector<HTMLElement>('.om-quick-tools button')?.focus();
            })(),
        })),
      ),
    );
    const more = iconButton('more', `More for ${name}`, () =>
      openMenu(more, [
        { label: 'Open as a note', icon: 'note', run: () => (view.close(), hooks.open(note.path)) },
        { label: 'Copy text', icon: 'copy', run: () => hooks.copy(readQuickNote(note.source).body.trimEnd()) },
        '-',
        { label: 'Delete', icon: 'trash', danger: true, run: () => void hooks.remove(note.path).then(refresh) },
      ]),
    );
    const element = el('article', 'om-quick-card', text, el('footer', 'om-quick-tools', colourButton, el('span', 'om-spacer'), editButton, more));
    element.dataset['colour'] = colour;
    element.setAttribute('aria-label', `${name}, ${NAMES[colour]}`);
    text.addEventListener('click', (e) => {
      const target = e.target as Element;
      const link = target.closest('a');
      if (link) {
        e.preventDefault(); // the page itself must never go there
        const { note: linked, heading } = link.dataset;
        if (linked !== undefined) {
          view.close();
          hooks.follow(linked, heading);
        } else if (/^(?:https?|mailto):/i.test(link.getAttribute('href') ?? '')) hooks.openLink(link.href);
        return;
      }
      const box = target.closest('input[type="checkbox"]');
      if (box) {
        const position = [...text.querySelectorAll('input[type="checkbox"]')].indexOf(box);
        void hooks.tick(note.source, position).then(async (next) => {
          if (next !== null) await save(note, next);
          render();
        });
      } else if (element.dataset['editing'] !== 'true' && getSelection()?.isCollapsed !== false) edit(note, element);
    });
    void hooks.draw(body, note.path).then(
      (drawn) => {
        for (const box of drawn.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
          box.disabled = false;
          box.setAttribute('aria-label', box.closest('li')?.textContent?.trim() || 'Task');
        }
        if (element.dataset['editing'] !== 'true') text.replaceChildren(el('div', 'markdown-body', drawn));
      },
      () => (text.textContent = body), // the plain text is better than nothing
    );
    cards.set(note.path, { element, source: note.source });
    return element;
  }

  const board = el('div', 'om-quick-board');
  const empty = el('p', 'om-quick-empty');
  const said = el('p', 'om-visually-hidden');
  said.setAttribute('role', 'status');

  function render(): void {
    // The board would take the field away from under the cursor.
    if (finish) return;
    const read = notes.map((note) => ({ note, ...readQuickNote(note.source) }));
    const counts = new Map<QuickColour, number>();
    for (const { colour } of read) counts.set(colour, (counts.get(colour) ?? 0) + 1);
    renderFilters(counts);
    const found = read
      .filter(({ colour, body }) => (shown === 'all' || colour === shown) && body.toLowerCase().includes(words))
      .sort((a, b) => b.note.modifiedAt - a.note.modifiedAt);
    const groups =
      order === 'new' || shown !== 'all'
        ? [el('div', 'om-quick-grid', ...found.map(({ note }) => cardOf(note)))]
        : QUICK_COLOURS.filter((colour) => found.some((entry) => entry.colour === colour)).map((colour) =>
            el(
              'section',
              'om-quick-group',
              el('h3', '', swatch(colour), NAMES[colour]),
              el('div', 'om-quick-grid', ...found.filter((entry) => entry.colour === colour).map(({ note }) => cardOf(note))),
            ),
          );
    board.replaceChildren(...groups);
    empty.hidden = found.length > 0;
    empty.textContent = notes.length === 0 ? 'No quick notes yet. Write the first one above.' : 'No quick note has these words and this colour.';
  }

  async function refresh(): Promise<void> {
    const next = await hooks.read();
    if (finish) return; // the card that is open checks the file when it saves
    const paths = new Set(next.map(({ path }) => path));
    for (const path of cards.keys()) if (!paths.has(path)) cards.delete(path);
    notes = next;
    render();
  }

  const search = el('input', 'om-input om-quick-search');
  search.type = 'search';
  search.placeholder = 'Search';
  search.setAttribute('aria-label', 'Search quick notes');
  search.addEventListener('input', () => {
    words = search.value.trim().toLowerCase();
    render();
  });
  const { dialog, closed } = showDialog(
    el(
      'section',
      'om-quick',
      el('header', 'om-graph-head', el('h2', '', 'Quick notes'), el('span', 'om-spacer'), search, iconButton('close', 'Close', () => dialog.close())),
      el('div', 'om-quick-scroll', composer, el('div', 'om-quick-bar', filters, orders.el), empty, board, said),
    ),
    'om-dialog--full om-quick-dialog',
  );
  dialog.setAttribute('aria-label', 'Quick notes');
  // A text that is not added yet must not go away with one click beside the board.
  void closed.then(async () => {
    await finish?.();
    if (isTheirs && field.value.trim() !== '') await hooks.create(field.value, newColour);
    hooks.onClose?.();
  });

  setNewColour(newColour);
  render();
  field.focus();
  const view: QuickNotesView = {
    refresh,
    compose(text, colour) {
      if (colour) setNewColour(colour);
      if (text !== '') field.value = field.value === '' ? text : `${field.value}\n${text}`;
      field.focus();
    },
    close: () => dialog.close(),
  };
  return view;
}
