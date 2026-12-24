/**
 * The page's side of the plugins (ADR-0037). It keeps the installed plugins,
 * starts one worker for each that is on, and answers their calls.
 *
 * Everything that comes out of a worker is hostile input. This module checks
 * the form, the rights and the paths; the worker checks nothing.
 */
import { MAX_DATA, isSafePath, readPlugin, wantedGrants, type Grant, type Manifest, type StoredPlugin } from './plugin-files.js';

export interface PluginFileList {
  files: Array<{ path: string; size: number; modifiedAt: number }>;
  folders: string[];
}
export interface PluginNote {
  path: string;
  text: string;
  /** Anchor and head of each selection. */
  ranges: Array<[number, number]>;
}

/** What the app does for a plugin, after the host checked that it may. */
export interface PluginApp {
  files(): Promise<PluginFileList>;
  read(path: string): Promise<string>;
  /** Fails when the note is not `before` any more. */
  write(path: string, text: string, before: string): Promise<void>;
  create(path: string, text: string): Promise<{ path: string; size: number; modifiedAt: number }>;
  createFolder(path: string): Promise<void>;
  trash(path: string): Promise<void>;
  open(path: string): Promise<void>;
  /** The open note, ready to change; undefined when there is none. */
  note(): PluginNote | undefined;
  /** Changes the open note. False when it is not `before` any more. */
  edit(before: PluginNote, text: string, ranges: Array<[number, number]>): boolean;
  /** The sites of new pictures from the web in `after`. */
  newPictures(before: string, after: string): Promise<string[]>;
  say(text: string, tone?: 'info' | 'error'): void;
  ask(question: { title: string; detail: string; action: string; danger?: boolean }): Promise<boolean>;
  /** Shows a window of a plugin. The answer changes it. */
  window(title: string, on: PageEvents): PluginPage;
  choose(title: string, find: (text: string) => Promise<Array<{ label: string; run(): void }>>): void;
}

export interface PluginStore {
  load(): Promise<StoredPlugin[]>;
  save(plugins: StoredPlugin[]): Promise<void>;
}

/** The part of `Worker` that this needs. */
export interface PluginWorker {
  postMessage(json: string): void;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

export interface SettingControl {
  id: number;
  kind: 'text' | 'textarea' | 'toggle' | 'dropdown' | 'slider' | 'button';
  value: string | number | boolean;
  label: string;
  placeholder: string;
  options: Array<[string, string]>;
  limits: number[];
}
export interface SettingRow {
  kind: 'heading' | 'text' | 'setting';
  text: string;
  detail: string;
  controls: SettingControl[];
}

/** What the user does on a page of rows. */
export interface PageEvents {
  set(control: number, value: unknown): void;
  onClose(): void;
}
export interface PluginPage {
  title(text: string): void;
  show(rows: SettingRow[]): void;
  close(): void;
}

export interface PluginInfo {
  manifest: Manifest;
  isOn: boolean;
  grants: readonly Grant[];
  /** What the plugin wants to do that OneMark does not have. */
  ignored: readonly string[];
  hasSettings: boolean;
  /** Why it stopped. */
  problem?: string;
}

export interface Plugins {
  list(): PluginInfo[];
  commands(): Array<{ label: string; run(): void }>;
  add(files: Iterable<File>): Promise<void>;
  turnOn(id: string): Promise<void>;
  turnOff(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Shows the settings of a plugin; the answer closes them. */
  settings(id: string, show: (rows: SettingRow[]) => void): { set(control: number, value: unknown): void; close(): void };
  filesChanged(): void;
  noteOpened(path: string): void;
  destroy(): void;
}

interface Running {
  worker: PluginWorker;
  commands: Array<{ id: string; name: string }>;
  ignored: string[];
  hasSettings: boolean;
  problem?: string;
  /** The note of the last command, as the plugin knows it. */
  session: number;
  note?: PluginNote;
  /** Changes run one after the other. */
  edits: Promise<void>;
  show?: (rows: SettingRow[]) => void;
  window?: PluginPage;
  lists: Map<number, (labels: string[]) => void>;
  /** Fires when the worker does not answer at all. */
  silence?: ReturnType<typeof setTimeout>;
}

export interface PluginHostOptions {
  libraryId: string;
  store: PluginStore;
  app: PluginApp;
  start: () => PluginWorker;
  /** The list, a state or the commands changed. */
  onChange(): void;
  startMs?: number;
}

const text = (value: unknown, limit: number): string => (typeof value === 'string' ? value.slice(0, limit) : '');
const list = (value: unknown, limit: number): unknown[] => (Array.isArray(value) ? value.slice(0, limit) : []);
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function readCommands(value: unknown): Running['commands'] {
  return list(value, 500).map((entry) => {
    const { id, name } = (entry ?? {}) as Record<string, unknown>;
    return { id: text(id, 200), name: text(name, 120).replace(/\s+/g, ' ') };
  });
}

const CONTROLS = ['text', 'textarea', 'toggle', 'dropdown', 'slider', 'button'];
function readControl(value: unknown): SettingControl[] {
  const control = (value ?? {}) as Record<string, unknown>;
  if (typeof control['id'] !== 'number' || !CONTROLS.includes(control['kind'] as string)) return [];
  const known = ['string', 'number', 'boolean'].includes(typeof control['value']);
  return [{
    id: control['id'],
    kind: control['kind'] as SettingControl['kind'],
    value: known ? (control['value'] as string) : '',
    label: text(control['label'], 100),
    placeholder: text(control['placeholder'], 200),
    options: list(control['options'], 1000).map((option) => [text(list(option, 2)[0], 200), text(list(option, 2)[1], 200)]),
    limits: list(control['limits'], 3).map(Number).filter(Number.isFinite),
  }];
}
function readRows(value: unknown): SettingRow[] {
  return list(value, 500).map((entry) => {
    const row = (entry ?? {}) as Record<string, unknown>;
    const kind = row['kind'] === 'heading' || row['kind'] === 'setting' ? row['kind'] : 'text';
    return {
      kind,
      text: text(row['text'], 1000),
      detail: text(row['detail'], 2000),
      controls: list(row['controls'], 20).flatMap(readControl),
    };
  });
}
function readRanges(value: unknown, length: number): Array<[number, number]> {
  const inside = (at: unknown): number => Math.max(0, Math.min(length, Math.trunc(Number(at)) || 0));
  const ranges = list(value, 1000).map((range): [number, number] => [inside(list(range, 2)[0]), inside(list(range, 2)[1])]);
  return ranges.length > 0 ? ranges : [[0, 0]];
}

export async function createPlugins(options: PluginHostOptions): Promise<Plugins> {
  const { libraryId, store, app, start, onChange, startMs = 20_000 } = options;
  let stored = await store.load().catch((): StoredPlugin[] => []);
  const running = new Map<string, Running>();
  let isDestroyed = false;

  const find = (id: string): StoredPlugin | undefined => stored.find((plugin) => plugin.manifest.id === id);
  const grantsOf = (id: string): Grant[] => {
    const grants = find(id)?.grants;
    return grants && Object.hasOwn(grants, libraryId) ? (grants[libraryId] as Grant[]) : [];
  };
  const isOn = (plugin: StoredPlugin): boolean => Object.hasOwn(plugin.grants, libraryId);

  let saving: Promise<void> = Promise.resolve();
  /** Another window can have changed the list, so each change starts from the disk. */
  function update(change: (plugins: StoredPlugin[]) => StoredPlugin[]): Promise<void> {
    const work = saving.then(async () => {
      const next = change(await store.load());
      await store.save(next);
      stored = next;
    });
    saving = work.catch(() => undefined);
    return work;
  }
  const patch = (id: string, change: (plugin: StoredPlugin) => StoredPlugin): Promise<void> =>
    update((plugins) => plugins.map((plugin) => (plugin.manifest.id === id ? change(plugin) : plugin)));

  // ── One plugin that runs ────────────────────────────────────────────────
  function stop(id: string, problem?: string): void {
    const run = running.get(id);
    if (!run) return;
    clearTimeout(run.silence);
    run.worker.terminate();
    delete run.show;
    run.window?.close();
    if (problem === undefined) running.delete(id);
    else {
      run.problem = problem;
      run.commands = [];
    }
    onChange();
  }

  function startPlugin(plugin: StoredPlugin): void {
    const { id, name } = plugin.manifest;
    running.get(id)?.worker.terminate();
    const run: Running = {
      worker: start(), commands: [], ignored: [], hasSettings: false, session: 0, edits: Promise.resolve(), lists: new Map(),
    };
    running.set(id, run);
    const isCurrent = (): boolean => running.get(id) === run && run.problem === undefined;
    run.worker.onerror = () => isCurrent() && stop(id, 'its worker did not start');
    run.worker.onmessage = (event) => {
      if (!isCurrent()) return;
      let message: Record<string, unknown> | null = null;
      try {
        message = JSON.parse(event.data) as Record<string, unknown> | null;
      } catch {
        // not a message
      }
      if (message) receive(plugin.manifest, run, message);
    };
    run.silence = setTimeout(() => {
      stop(id, 'it did not start in time');
      app.say(`${name} did not start in time.`, 'error');
    }, startMs);
    void visibleFiles(id).then((files) => {
      if (isCurrent()) tell(run, { type: 'start', manifest: plugin.manifest, code: plugin.code, data: plugin.data, files });
    });
  }
  const tell = (run: Running, message: object): void => run.worker.postMessage(JSON.stringify(message));
  /** Names are part of the notes: a plugin without the right sees none. */
  const visibleFiles = async (id: string): Promise<PluginFileList> =>
    grantsOf(id).includes('read') ? app.files().catch(() => ({ files: [], folders: [] })) : { files: [], folders: [] };

  function receive(manifest: Manifest, run: Running, message: Record<string, unknown>): void {
    const { id, name } = manifest;
    const say = (what: string, tone?: 'error'): void => app.say(`${name}: ${what}`, tone);
    switch (message['type']) {
      case 'started':
        clearTimeout(run.silence);
        run.commands = readCommands(message['commands']);
        run.ignored = list(message['ignored'], 20).map((what) => text(what, 80));
        run.hasSettings = message['hasSettings'] === true;
        onChange();
        break;
      case 'failed': case 'crashed':
        stop(id, text(message['message'], 300));
        say(`stopped, because ${text(message['message'], 300)}`, 'error');
        break;
      case 'commands':
        run.commands = readCommands(message['commands']);
        onChange();
        break;
      case 'error': say(text(message['message'], 300), 'error'); break;
      case 'notice': say(text(message['text'], 300)); break;
      case 'unavailable':
        say(message['reason'] === 'note' ? 'open a note first. This command changes the open note.' : 'this command has nothing to do here.');
        break;
      case 'call': void answer(manifest, run, message); break;
      case 'edit': run.edits = run.edits.then(() => edit(manifest, run, message)).catch((error: unknown) => say(reasonOf(error), 'error')); break;
      case 'rows':
        if (message['surface'] === 'window') run.window?.show(readRows(message['rows']));
        else run.show?.(readRows(message['rows']));
        break;
      case 'window': openWindow(name, run); break;
      case 'window-title': run.window?.title(`${name}: ${text(message['title'], 80)}`); break;
      case 'window-close': run.window?.close(); break;
      case 'list': choose(manifest, run, text(message['placeholder'], 80)); break;
      case 'found': {
        const at = Number(message['id']);
        run.lists.get(at)?.(list(message['labels'], 200).map((label) => text(label, 300)));
        run.lists.delete(at);
        break;
      }
      default: break;
    }
  }

  function openWindow(name: string, run: Running): void {
    run.window?.close();
    const page = app.window(name, {
      set: (control, value) => tell(run, { type: 'set', surface: 'window', control, value }),
      onClose() {
        if (run.window !== page) return;
        delete run.window;
        tell(run, { type: 'window-closed' });
      },
    });
    run.window = page;
  }

  let nextList = 1;
  function choose({ name }: Manifest, run: Running, placeholder: string): void {
    app.choose(placeholder === '' ? name : `${name}: ${placeholder}`, async (query) => {
      const at = nextList++;
      const labels = await new Promise<string[]>((resolve) => {
        // A newer question replaces an older one that nobody waits for.
        for (const settle of run.lists.values()) settle([]);
        run.lists.clear();
        run.lists.set(at, resolve);
        tell(run, { type: 'find', id: at, text: query });
      });
      return labels.map((label, index) => ({ label, run: () => tell(run, { type: 'choose', index }) }));
    });
  }

  /** Asks before a change by a plugin shows a picture from the web. */
  async function mayShow({ name }: Manifest, before: string, after: string): Promise<boolean> {
    const sites = await app.newPictures(before, after);
    if (sites.length === 0) return true;
    return app.ask({
      title: `${name} adds a picture from ${sites.slice(0, 3).join(', ')}`,
      detail: 'OneMark loads the picture when it shows the note, and its address can hold text of your notes. Add it only when you expect it.',
      action: 'Add the picture',
    });
  }

  async function edit(manifest: Manifest, run: Running, message: Record<string, unknown>): Promise<void> {
    const before = run.note;
    // From an older command: a newer one has replaced the note.
    if (!before || message['session'] !== run.session || typeof message['text'] !== 'string') return;
    const after = message['text'];
    if (after !== before.text && !(await mayShow(manifest, before.text, after))) {
      delete run.note;
      return;
    }
    const ranges = readRanges(message['ranges'], after.length);
    if (app.edit(before, after, ranges)) {
      run.note = { ...before, text: after, ranges };
      return;
    }
    delete run.note;
    throw new Error('nothing changed, because the note is different now. Run the command again.');
  }

  async function answer(manifest: Manifest, run: Running, message: Record<string, unknown>): Promise<void> {
    const reply = (result: object): void => {
      if (running.get(manifest.id) === run && run.problem === undefined) tell(run, { type: 'reply', id: message['id'], ...result });
    };
    try {
      const value = await perform(manifest, text(message['method'], 40), list(message['args'], 3));
      reply({ value: value ?? null });
    } catch (error) {
      reply({ error: reasonOf(error) });
    }
  }

  async function perform(manifest: Manifest, method: string, args: unknown[]): Promise<unknown> {
    const { id } = manifest;
    const [path, content] = args;
    if (method === 'saveData') {
      if (typeof path !== 'string' || path.length > MAX_DATA) throw new Error('the settings are too big');
      return patch(id, (plugin) => ({ ...plugin, data: path }));
    }
    const right: Grant = method === 'read' || method === 'open' ? 'read' : 'write';
    if (!grantsOf(id).includes(right)) {
      throw new Error(right === 'read' ? 'it may not read your notes' : 'it may not change your notes');
    }
    if (method === 'create' || method === 'createFolder') {
      if (!isSafePath(path)) throw new Error('this name is not allowed');
      if (method === 'createFolder') return app.createFolder(path);
      if (!/\.(?:md|markdown)$/i.test(path)) throw new Error('plugins can only create notes');
      if (typeof content !== 'string') throw new Error('a note needs a text');
      if (!(await mayShow(manifest, '', content))) throw new Error('you did not allow the picture');
      return app.create(path, content);
    }
    return performOnNote(manifest, method, args);
  }

  /** The calls that need a note that is there. The list is also the path check. */
  async function performOnNote(manifest: Manifest, method: string, [path, content, before]: unknown[]): Promise<unknown> {
    const { files } = await app.files();
    const known = files.find((file) => file.path === path);
    if (!known) throw new Error('this note does not exist');
    switch (method) {
      case 'read': return app.read(known.path);
      case 'open': return app.open(known.path);
      case 'write': {
        if (typeof content !== 'string') throw new Error('a note needs a text');
        const now = await app.read(known.path);
        if (typeof before === 'string' && before !== now) throw new Error('the note changed in the meantime');
        if (content === now) return undefined;
        if (!(await mayShow(manifest, now, content))) throw new Error('you did not allow the picture');
        return app.write(known.path, content, now);
      }
      case 'trash': {
        const sure = await app.ask({
          title: `${manifest.name} wants to delete ${known.path}`,
          detail: 'You can undo this for a few seconds.',
          action: 'Delete',
          danger: true,
        });
        if (!sure) throw new Error('you did not allow it');
        return app.trash(known.path);
      }
      default: throw new Error('OneMark does not have this');
    }
  }

  function runCommand(id: string, command: string): void {
    const run = running.get(id);
    if (!run || run.problem !== undefined) return;
    const note = app.note();
    run.session++;
    if (note) run.note = note;
    else delete run.note;
    tell(run, { type: 'run', id: command, note: note ? { ...note, session: run.session } : undefined });
  }

  // ── The list ────────────────────────────────────────────────────────────
  for (const plugin of stored) if (isOn(plugin)) startPlugin(plugin);

  return {
    list: () =>
      stored.map((plugin) => {
        const run = running.get(plugin.manifest.id);
        return {
          manifest: plugin.manifest,
          isOn: isOn(plugin),
          grants: isOn(plugin) ? grantsOf(plugin.manifest.id) : wantedGrants(plugin.code),
          ignored: run?.ignored ?? [],
          hasSettings: run?.hasSettings === true && run.problem === undefined,
          ...(run?.problem === undefined ? {} : { problem: run.problem }),
        };
      }),
    commands: () =>
      [...running].flatMap(([id, run]) =>
        run.commands.map((command) => ({
          label: `${find(id)?.manifest.name ?? id}: ${command.name}`,
          run: () => runCommand(id, command.id),
        })),
      ),
    async add(files) {
      const plugin = await readPlugin(files);
      const { id } = plugin.manifest;
      // New code gets no old rights, but it keeps the settings of the user.
      await update((plugins) => {
        const old = plugins.find((other) => other.manifest.id === id);
        return [...plugins.filter((other) => other.manifest.id !== id), { ...plugin, data: plugin.data ?? old?.data ?? null }];
      });
      stop(id);
      onChange();
    },
    async turnOn(id) {
      const plugin = find(id);
      if (!plugin) return;
      await patch(id, (old) => ({ ...old, grants: { ...old.grants, [libraryId]: wantedGrants(old.code) } }));
      const next = find(id);
      if (next && !isDestroyed) startPlugin(next);
      onChange();
    },
    async turnOff(id) {
      stop(id);
      await patch(id, (old) => ({ ...old, grants: Object.fromEntries(Object.entries(old.grants).filter(([library]) => library !== libraryId)) }));
      onChange();
    },
    async remove(id) {
      stop(id);
      await update((plugins) => plugins.filter((plugin) => plugin.manifest.id !== id));
      onChange();
    },
    settings(id, show) {
      const run = running.get(id);
      if (run) {
        run.show = show;
        tell(run, { type: 'open-settings' });
      }
      return {
        set: (control, value) => run && tell(run, { type: 'set', surface: 'settings', control, value }),
        close() {
          if (!run) return;
          delete run.show;
          tell(run, { type: 'close-settings' });
        },
      };
    },
    filesChanged() {
      for (const [id, run] of running) {
        if (run.problem !== undefined || !grantsOf(id).includes('read')) continue;
        void visibleFiles(id).then((files) => running.get(id) === run && tell(run, { type: 'files', list: files }));
      }
    },
    noteOpened(path) {
      // The name of a note is part of the notes.
      for (const [id, run] of running) if (run.problem === undefined && grantsOf(id).includes('read')) tell(run, { type: 'opened', path });
    },
    destroy() {
      isDestroyed = true;
      for (const run of running.values()) {
        clearTimeout(run.silence);
        run.worker.terminate();
      }
      running.clear();
    },
  };
}
