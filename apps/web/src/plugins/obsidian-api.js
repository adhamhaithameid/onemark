/**
 * The part of Obsidian's plugin API that OneMark has, written for the inside
 * of the sandbox (ADR-0037). This file never runs in the page: QuickJS runs
 * it, next to the code of one plugin, and the plugin can change all of it.
 * So nothing here protects anything. The page checks every message again.
 *
 * `send` and `startTimer` are the only two ways out. The value of this file is
 * a function that gives back the three ways in.
 */
(send, startTimer) => {
  const post = (message) => send(JSON.stringify(message));
  const messageOf = (error) => (error instanceof Error ? error.message : String(error));

  // ── What is not here ──────────────────────────────────────────────────
  /** Names that the plugin looked for and did not find, for the error text. */
  const missing = new Set();
  /** Functions that OneMark accepts but cannot do. The user sees this list. */
  const ignored = new Set();
  function explain(error) {
    const names = [...missing].slice(-5).join(', ');
    return names === '' ? messageOf(error) : `${messageOf(error)} (OneMark does not have: ${names})`;
  }
  const fail = (error) => post({ type: 'error', message: explain(error) });
  /** Runs a function of the plugin; an error goes to the user, not up. */
  function guard(run) {
    try {
      const result = run();
      if (result && typeof result.then === 'function') result.then(undefined, fail);
      return result;
    } catch (error) {
      fail(error);
      return undefined;
    }
  }
  /** Below an object: remembers each name that the object does not have. */
  const noting = (where) =>
    new Proxy({}, {
      get(target, name) {
        if (typeof name === 'string' && !(name in Object.prototype) && name !== 'then' && name !== 'toJSON') missing.add(`${where}.${name}`);
        return Reflect.get(target, name);
      },
    });
  const withNotes = (where, members) => Object.setPrototypeOf(members, noting(where));

  // ── Timers and globals ────────────────────────────────────────────────
  const timers = new Map();
  let nextTimer = 1;
  function addTimer(run, ms, args, isRepeating) {
    const id = nextTimer++;
    timers.set(id, { run: () => run(...args), ms: Number(ms) || 0, isRepeating });
    startTimer(id, Number(ms) || 0);
    return id;
  }
  const stopTimer = (id) => void timers.delete(id);
  const log = () => undefined;

  // ── Elements ──────────────────────────────────────────────────────────
  /** Looks enough like an element for a settings page: text, tag, children. */
  class El {
    constructor(tag = 'div', options = undefined) {
      this.tagName = tag.toUpperCase();
      this.nodes = [];
      this.style = {};
      this.dataset = {};
      this.classList = { add: log, remove: log, toggle: log, contains: () => false };
      this.value = '';
      this.parentElement = null;
      // A text here is a class name.
      if (options?.text !== undefined) this.setText(options.text);
    }
    get textContent() {
      return this.nodes.map((node) => (node instanceof El ? node.textContent : node)).join('');
    }
    set textContent(text) { this.nodes = [String(text)]; }
    get innerText() { return this.textContent; }
    set innerText(text) { this.textContent = text; }
    get innerHTML() { return this.textContent; }
    set innerHTML(html) { this.textContent = String(html).replace(/<[^>]*>/g, ''); }
    get children() { return this.nodes.filter((node) => node instanceof El); }
    get firstChild() { return this.nodes[0] ?? null; }
    setText(text) { this.nodes = [text instanceof El ? text : String(text)]; }
    append(...nodes) {
      for (const node of nodes) {
        if (node instanceof El) node.parentElement = this;
        this.nodes.push(node instanceof El ? node : String(node));
      }
    }
    appendChild(node) { this.append(node); return node; }
    appendText(text) { this.append(text); }
    createEl(tag, options, then) {
      const node = this.appendChild(new El(tag, options));
      then?.(node);
      return node;
    }
    createDiv(options, then) { return this.createEl('div', options, then); }
    createSpan(options, then) { return this.createEl('span', options, then); }
    empty() { this.nodes = []; }
    remove() {
      if (this.parentElement) this.parentElement.nodes = this.parentElement.nodes.filter((node) => node !== this);
    }
    detach() { this.remove(); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
  }
  for (const name of [
    'addClass', 'addClasses', 'removeClass', 'toggleClass', 'setAttribute', 'setAttr', 'setAttrs', 'removeAttribute',
    'addEventListener', 'removeEventListener', 'focus', 'blur', 'click', 'show', 'hide', 'toggle', 'setCssStyles',
    'setCssProps', 'on', 'off', 'onClickEvent', 'scrollIntoView', 'select',
  ]) El.prototype[name] = log;

  // ── Files ─────────────────────────────────────────────────────────────
  class TAbstractFile {
    constructor(path) {
      this.path = path;
      this.name = path.split('/').pop();
      this.vault = vault;
    }
    get parent() {
      const at = this.path.lastIndexOf('/');
      return this.path === '/' ? null : folderAt(at < 0 ? '/' : this.path.slice(0, at));
    }
  }
  class TFile extends TAbstractFile {
    constructor(entry) {
      super(entry.path);
      this.update(entry);
    }
    get extension() { return this.name.includes('.') ? this.name.split('.').pop() : ''; }
    get basename() { return this.name.replace(/\.[^.]*$/, ''); }
    update({ size, modifiedAt }) { this.stat = { size, mtime: modifiedAt, ctime: modifiedAt }; }
  }
  class TFolder extends TAbstractFile {
    get children() {
      return [...folders.values(), ...files.values()].filter((entry) => entry !== this && entry.parent === this);
    }
    isRoot() { return this.path === '/'; }
  }
  const files = new Map();
  const folders = new Map();
  const folderAt = (path) => folders.get(path) ?? null;
  const normalizePath = (path) => String(path).replace(/[\\/]+/g, '/').replace(/^\/|\/$/g, '').replace(/\u00a0/g, ' ').normalize() || '/';

  /** Takes a new list of files, and tells the plugin what is different. */
  function takeFiles(list, isFirst) {
    folders.clear();
    for (const path of ['/', ...list.folders]) folders.set(path, new TFolder(path));
    const events = [];
    const seen = new Set();
    for (const entry of list.files) {
      seen.add(entry.path);
      const known = files.get(entry.path);
      if (!known) {
        files.set(entry.path, new TFile(entry));
        events.push(['create', files.get(entry.path)]);
      } else if (known.stat.mtime !== entry.modifiedAt || known.stat.size !== entry.size) {
        known.update(entry);
        events.push(['modify', known]);
      }
    }
    for (const [path, file] of files) {
      if (seen.has(path)) continue;
      files.delete(path);
      events.push(['delete', file]);
    }
    if (!isFirst) for (const [name, file] of events) vault.trigger(name, file);
  }

  // ── Calls to the page ─────────────────────────────────────────────────
  const waiting = new Map();
  let nextCall = 1;
  const call = (method, ...args) =>
    new Promise((resolve, reject) => {
      const id = nextCall++;
      waiting.set(id, { resolve, reject });
      post({ type: 'call', id, method, args });
    });

  class Events {
    on(name, run) {
      const ref = { name, run, from: this };
      this.refs().add(ref);
      return ref;
    }
    off(name, run) {
      for (const ref of this.refs()) if (ref.name === name && ref.run === run) this.refs().delete(ref);
    }
    offref(ref) { this.refs().delete(ref); }
    trigger(name, ...args) {
      for (const ref of [...this.refs()]) if (ref.name === name) guard(() => ref.run(...args));
    }
    refs() {
      if (!listeners.has(this)) listeners.set(this, new Set());
      return listeners.get(this);
    }
  }
  const listeners = new Map();
  /** An object of the app: events, its members, and a note of what it lacks. */
  function part(where, members) {
    for (const name of ['on', 'off', 'offref', 'trigger', 'refs']) members[name] = Events.prototype[name];
    return withNotes(where, members);
  }

  const pathOf = (file) => (typeof file === 'string' ? file : file.path);
  const vault = part('vault', {
    getName: () => 'OneMark',
    configDir: '.obsidian',
    getConfig: () => undefined,
    getRoot: () => folderAt('/'),
    getFiles: () => [...files.values()],
    getMarkdownFiles: () => [...files.values()],
    getAllLoadedFiles: () => [...folders.values(), ...files.values()],
    getAllFolders: () => [...folders.values()],
    getAbstractFileByPath: (path) => files.get(path) ?? folderAt(path),
    getFileByPath: (path) => files.get(path) ?? null,
    getFolderByPath: folderAt,
    read: (file) => call('read', pathOf(file)),
    cachedRead: (file) => call('read', pathOf(file)),
    modify: (file, text) => call('write', pathOf(file), String(text)),
    async append(file, text) {
      const before = await call('read', pathOf(file));
      await call('write', pathOf(file), before + text, before);
    },
    async process(file, change) {
      const before = await call('read', pathOf(file));
      const after = String(change(before));
      if (after !== before) await call('write', pathOf(file), after, before);
      return after;
    },
    async create(path, text = '') {
      const entry = await call('create', normalizePath(path), String(text));
      if (!files.has(entry.path)) files.set(entry.path, new TFile(entry));
      return files.get(entry.path);
    },
    async createFolder(path) {
      const clean = normalizePath(path);
      await call('createFolder', clean);
      if (!folders.has(clean)) folders.set(clean, new TFolder(clean));
      return folders.get(clean);
    },
    delete: (file) => call('trash', pathOf(file)),
    trash: (file) => call('trash', pathOf(file)),
  });
  folders.set('/', new TFolder('/'));

  // ── The editor ────────────────────────────────────────────────────────
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  /**
   * A copy of the open note. The plugin changes the copy, and the page gets
   * the new text after each turn, as one change that one Undo takes back.
   */
  class Editor {
    constructor({ session, text, ranges }) {
      this.session = session;
      this.text = text;
      this.ranges = ranges;
      this.isChanged = false;
      this.cm = undefined;
    }
    getDoc() { return this; }
    refresh() {}
    focus() {}
    blur() {}
    hasFocus() { return true; }
    scrollIntoView() {}
    scrollTo() {}
    getScrollInfo() { return { top: 0, left: 0 }; }
    getValue() { return this.text; }
    setValue(text) { this.replace(0, this.text.length, String(text)); }
    lines() { return this.text.split('\n'); }
    getLine(line) { return this.lines()[line] ?? ''; }
    lineCount() { return this.lines().length; }
    lastLine() { return this.lineCount() - 1; }
    posToOffset({ line, ch }) {
      const lines = this.lines();
      if (line < 0) return 0;
      if (line >= lines.length) return this.text.length;
      let offset = 0;
      for (let i = 0; i < line; i++) offset += lines[i].length + 1;
      return offset + clamp(ch ?? lines[line].length, 0, lines[line].length);
    }
    offsetToPos(offset) {
      const before = this.text.slice(0, clamp(offset, 0, this.text.length)).split('\n');
      return { line: before.length - 1, ch: before[before.length - 1].length };
    }
    /** Replaces a part of the text, and moves the selections with it. */
    replace(from, to, insert) {
      this.text = this.text.slice(0, from) + insert + this.text.slice(to);
      const move = (at) => (at <= from ? at : at >= to ? at + insert.length - (to - from) : from + insert.length);
      this.ranges = this.ranges.map(([anchor, head]) => [move(anchor), move(head)]);
      this.isChanged = true;
    }
    getRange(from, to) { return this.text.slice(this.posToOffset(from), this.posToOffset(to)); }
    replaceRange(text, from, to = from) {
      const [start, end] = [this.posToOffset(from), this.posToOffset(to)];
      this.replace(Math.min(start, end), Math.max(start, end), String(text));
    }
    setLine(line, text) { this.replaceRange(text, { line, ch: 0 }, { line, ch: this.getLine(line).length }); }
    getSelection() {
      return this.ranges.map(([a, b]) => this.text.slice(Math.min(a, b), Math.max(a, b))).join('\n');
    }
    somethingSelected() { return this.ranges.some(([a, b]) => a !== b); }
    replaceSelection(text) {
      const insert = String(text);
      // From the end, so that the earlier places stay right.
      const order = this.ranges.map((_, i) => i).sort((a, b) => Math.min(...this.ranges[b]) - Math.min(...this.ranges[a]));
      for (const i of order) {
        const [from, to] = [Math.min(...this.ranges[i]), Math.max(...this.ranges[i])];
        this.replace(from, to, insert);
        this.ranges[i] = [from + insert.length, from + insert.length];
      }
    }
    getCursor(side = 'head') {
      const [anchor, head] = this.ranges[0];
      const at = { anchor, head, from: Math.min(anchor, head), to: Math.max(anchor, head) }[side];
      return this.offsetToPos(at ?? head);
    }
    listSelections() {
      return this.ranges.map(([anchor, head]) => ({ anchor: this.offsetToPos(anchor), head: this.offsetToPos(head) }));
    }
    setSelections(list) {
      if (list.length === 0) return;
      this.ranges = list.map(({ anchor, head }) => [this.posToOffset(anchor), this.posToOffset(head ?? anchor)]);
      this.isChanged = true;
    }
    setSelection(anchor, head = anchor) { this.setSelections([{ anchor, head }]); }
    setCursor(line, ch = 0) {
      const at = typeof line === 'number' ? { line, ch } : line;
      this.setSelections([{ anchor: at, head: at }]);
    }
    wordAt(pos) {
      const line = this.getLine(pos.line);
      const isWord = (ch) => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
      let [from, to] = [pos.ch, pos.ch];
      while (isWord(line[from - 1])) from--;
      while (isWord(line[to])) to++;
      return from === to ? null : { from: { line: pos.line, ch: from }, to: { line: pos.line, ch: to } };
    }
    transaction({ changes = [], selection, selections, replaceSelection }) {
      if (replaceSelection !== undefined) this.replaceSelection(replaceSelection);
      const spans = changes.map(({ from, to, text }) => ({ from: this.posToOffset(from), to: this.posToOffset(to ?? from), text }));
      for (const { from, to, text } of spans.sort((a, b) => b.from - a.from)) this.replace(from, to, String(text ?? ''));
      const wanted = selections ?? (selection ? [selection] : []);
      this.setSelections(wanted.map(({ from, to }) => ({ anchor: from, head: to ?? from })));
    }
    processLines(read, write) {
      const lines = this.lines();
      const values = lines.map((line, i) => read(i, line));
      const changes = lines.map((line, i) => write(i, line, values[i])).filter(Boolean);
      if (changes.length > 0) this.transaction({ changes });
    }
  }
  Object.setPrototypeOf(Editor.prototype, noting('editor'));

  let editor = null;
  let activePath = null;
  const activeFile = () => {
    if (activePath === null) return null;
    // Without the right to read notes, the plugin still knows the note that it changes.
    return files.get(activePath) ?? new TFile({ path: activePath, size: 0, modifiedAt: 0 });
  };
  class MarkdownView {
    constructor() {
      this.editor = editor;
      // Where plugins from before Obsidian 1.0 look for it.
      this.sourceMode = { cmEditor: editor };
      this.file = activeFile();
      this.app = app;
      this.containerEl = new El();
      this.contentEl = new El();
    }
    getViewType() { return 'markdown'; }
    getMode() { return 'source'; }
    getViewData() { return editor?.getValue() ?? ''; }
    get data() { return this.getViewData(); }
    save() { return Promise.resolve(); }
  }
  const activeView = () => (editor ? new MarkdownView() : null);
  const leaf = () => ({ view: activeView(), openFile: (file) => call('open', pathOf(file)) });
  const workspace = part('workspace', {
    layoutReady: true,
    onLayoutReady: (run) => void guard(run),
    getActiveFile: activeFile,
    getActiveViewOfType: (type) => (type?.prototype === MarkdownView.prototype ? activeView() : null),
    get activeEditor() { return editor ? { editor, file: activeFile() } : null; },
    get activeLeaf() { return editor ? leaf() : null; },
    getLeaf: leaf,
    getMostRecentLeaf: leaf,
    getLeavesOfType: () => [],
    iterateAllLeaves: log,
    updateOptions: log,
    openLinkText: (path) => call('open', String(path).replace(/#.*$/, '')),
  });
  const metadataCache = part('metadataCache', {});
  const fileManager = withNotes('fileManager', { trashFile: (file) => call('trash', pathOf(file)) });
  const local = new Map();
  const app = withNotes('app', {
    vault, workspace, metadataCache, fileManager, isMobile: false,
    loadLocalStorage: (key) => local.get(key) ?? null,
    saveLocalStorage: (key, value) => void local.set(key, value),
    isDarkMode: () => false,
    // Other plugins and the parts of Obsidian itself: there are none.
    plugins: withNotes('app.plugins', { plugins: {}, manifests: {}, enabledPlugins: new Set(), getPlugin: () => null }),
    internalPlugins: withNotes('app.internalPlugins', { plugins: {}, getPluginById: () => null, getEnabledPluginById: () => null }),
  });

  // ── The plugin ────────────────────────────────────────────────────────
  class Component {
    constructor() { this.undo = []; }
    onload() {}
    onunload() {}
    load() { return this.onload(); }
    unload() { for (const run of this.undo.splice(0)) guard(run); guard(() => this.onunload()); }
    addChild(child) { guard(() => child.load()); return child; }
    removeChild(child) { child.unload(); return child; }
    register(run) { this.undo.push(run); }
    registerEvent(ref) { this.undo.push(() => ref?.from?.offref(ref)); }
    registerDomEvent() { ignored.add('events of the page'); }
    registerInterval(id) { this.undo.push(() => stopTimer(id)); return id; }
  }
  const commands = new Map();
  let data = null;
  let tab = null;
  class Plugin extends Component {
    constructor(appOfPlugin, manifest) {
      super();
      this.app = appOfPlugin;
      this.manifest = manifest;
    }
    addCommand(command) {
      commands.set(String(command.id), command);
      return command;
    }
    removeCommand(id) { commands.delete(id); }
    addRibbonIcon(_icon, title, run) {
      this.addCommand({ id: `ribbon:${title}`, name: String(title), callback: () => run({ preventDefault: log, stopPropagation: log }) });
      return new El();
    }
    addStatusBarItem() { ignored.add('the status bar'); return new El(); }
    addSettingTab(next) { tab = next; }
    loadData() { return Promise.resolve(data === null ? null : JSON.parse(data)); }
    async saveData(value) {
      data = JSON.stringify(value) ?? null;
      await call('saveData', data);
    }
  }
  for (const [name, what] of Object.entries({
    registerMarkdownPostProcessor: 'changes to the Read view',
    registerMarkdownCodeBlockProcessor: 'views of code blocks',
    registerEditorExtension: 'changes to the editor itself',
    registerEditorSuggest: 'suggestions while you write',
    registerView: 'panes of its own',
    registerHoverLinkSource: 'previews of links',
    registerExtensions: 'other types of files',
    registerObsidianProtocolHandler: 'obsidian:// links',
    registerCliHandler: 'the command line',
  })) Plugin.prototype[name] = () => (ignored.add(what), undefined);

  // ── Settings ──────────────────────────────────────────────────────────
  class Control {
    constructor(kind) {
      this.kind = kind;
      this.value = kind === 'toggle' ? false : '';
      this.options = [];
      this.label = '';
      this.inputEl = this.selectEl = this.toggleEl = this.buttonEl = this.sliderEl = this.extraSettingsEl = new El('input');
    }
    getValue() { return this.value; }
    setValue(value) { this.value = value; return this; }
    onChange(run) { this.changed = run; return this; }
    onClick(run) { this.changed = () => run({ preventDefault: log, stopPropagation: log }); return this; }
    setPlaceholder(text) { this.placeholder = String(text); return this; }
    setButtonText(text) { this.label = String(text); return this; }
    setIcon(name) { this.icon = String(name); return this; }
    setTooltip(text) { this.tooltip = String(text); return this; }
    setLimits(min, max, step) { this.limits = [min, max, step]; return this; }
    addOption(value, label) { this.options.push([String(value), String(label)]); return this; }
    addOptions(options) { for (const [value, label] of Object.entries(options)) this.addOption(value, label); return this; }
  }
  for (const name of ['setDisabled', 'setCta', 'removeCta', 'setWarning', 'setDestructive', 'setClass', 'setDynamicTooltip', 'showTooltip', 'setInstant']) {
    Control.prototype[name] = function same() { return this; };
  }

  class Setting {
    constructor(container) {
      this.settingEl = container.createDiv();
      this.settingEl.setting = this;
      this.controls = [];
      this.nameEl = new El();
      this.descEl = new El();
      this.controlEl = new El();
      this.infoEl = new El();
    }
    setName(text) { this.nameEl.setText(text); return this; }
    setDesc(text) { this.descEl.setText(text); return this; }
    setHeading() { this.isHeading = true; return this; }
    setClass() { return this; }
    setTooltip() { return this; }
    setDisabled() { return this; }
    clear() { this.controls = []; return this; }
    add(kind, run) {
      const control = new Control(kind);
      this.controls.push(control);
      run(control);
      return this;
    }
    addText(run) { return this.add('text', run); }
    addSearch(run) { return this.add('text', run); }
    addMomentFormat(run) { return this.add('text', run); }
    addColorPicker(run) { return this.add('text', run); }
    addTextArea(run) { return this.add('textarea', run); }
    addToggle(run) { return this.add('toggle', run); }
    addDropdown(run) { return this.add('dropdown', run); }
    addSlider(run) { return this.add('slider', run); }
    addButton(run) { return this.add('button', run); }
    addExtraButton(run) { return this.add('button', run); }
  }
  class PluginSettingTab {
    constructor(appOfPlugin, plugin) {
      this.app = appOfPlugin;
      this.plugin = plugin;
      this.containerEl = new El();
    }
    display() {}
    hide() {}
  }

  /** The controls on the screen; the page names one by its place. */
  let shownControls = [];
  let shownRows = '';
  let isSettingsOpen = false;
  function rowsOf(root) {
    shownControls = [];
    const rows = [];
    const visit = (node) => {
      if (!(node instanceof El)) {
        if (node.trim() !== '') rows.push({ kind: 'text', text: node });
      } else if (node.setting) {
        const { nameEl, descEl, controls, isHeading } = node.setting;
        rows.push({
          kind: isHeading ? 'heading' : 'setting',
          text: nameEl.textContent,
          detail: descEl.textContent,
          controls: controls.map((control) => {
            shownControls.push(control);
            const { kind, value, placeholder, options, label, icon, tooltip, limits } = control;
            return { id: shownControls.length - 1, kind, value, placeholder, options, label: label || tooltip || icon || '', limits };
          }),
        });
      } else if (/^H[1-6]$/.test(node.tagName)) rows.push({ kind: 'heading', text: node.textContent, detail: '', controls: [] });
      else if (node.nodes.some((child) => child instanceof El && holdsSetting(child))) node.nodes.forEach(visit);
      else if (node.textContent.trim() !== '') rows.push({ kind: 'text', text: node.textContent });
    };
    root.nodes.forEach(visit);
    return rows;
  }
  const holdsSetting = (node) => node.setting !== undefined || node.children.some(holdsSetting);

  // ── Lists to choose from ──────────────────────────────────────────────
  class Notice {
    constructor(text) {
      this.noticeEl = this.messageEl = new El();
      this.setMessage(text);
    }
    setMessage(text) {
      post({ type: 'notice', text: text instanceof El ? text.textContent : String(text) });
      return this;
    }
    hide() {}
  }
  let openList = null;
  class Modal {
    constructor(appOfPlugin) {
      this.app = appOfPlugin;
      this.containerEl = new El();
      this.modalEl = new El();
      this.titleEl = new El();
      this.contentEl = new El();
      this.scope = { register: log, unregister: log };
    }
    onOpen() {}
    onClose() {}
    setTitle(text) { this.titleEl.setText(text); return this; }
    setContent(text) { this.contentEl.setText(text); return this; }
    open() { throw new Error('OneMark does not show the windows of plugins'); }
    close() {}
  }
  class SuggestModal extends Modal {
    constructor(appOfPlugin) {
      super(appOfPlugin);
      this.limit = 100;
      this.inputEl = new El('input');
      this.resultContainerEl = new El();
      this.emptyStateText = '';
    }
    setPlaceholder(text) { this.placeholder = String(text); }
    setInstructions() {}
    open() {
      openList = this;
      guard(() => this.onOpen());
      post({ type: 'list', placeholder: this.placeholder ?? '' });
    }
    async find(text) {
      this.found = [...((await this.getSuggestions(text)) ?? [])].slice(0, this.limit);
      return this.found.map((item) => {
        const row = new El();
        this.renderSuggestion(item, row);
        return row.textContent;
      });
    }
    choose(index) {
      const item = this.found?.[index];
      if (item === undefined) return;
      const event = { preventDefault: log };
      if (this.selectSuggestion) this.selectSuggestion(item, event);
      else this.onChooseSuggestion(item, event);
      guard(() => this.onClose());
    }
  }
  /** The best match first: whole text at the start, inside, then letter by letter. */
  function prepareFuzzySearch(query) {
    const wanted = query.toLowerCase().replace(/\s+/g, '');
    return (text) => {
      const low = text.toLowerCase();
      const at = low.indexOf(query.toLowerCase());
      if (at >= 0) return { score: -at / 1000, matches: [[at, at + query.length]] };
      const matches = [];
      let from = 0;
      for (const letter of wanted) {
        const found = low.indexOf(letter, from);
        if (found < 0) return null;
        matches.push([found, found + 1]);
        from = found + 1;
      }
      return { score: -1 - (from - wanted.length) / 1000, matches };
    };
  }
  class FuzzySuggestModal extends SuggestModal {
    getSuggestions(text) {
      const match = prepareFuzzySearch(text);
      return this.getItems()
        .map((item) => ({ item, match: match(this.getItemText(item)) }))
        .filter((row) => row.match)
        .sort((a, b) => b.match.score - a.match.score);
    }
    renderSuggestion({ item }, node) { node.setText(this.getItemText(item)); }
    onChooseSuggestion({ item }, event) { this.onChooseItem(item, event); }
  }

  // ── The module `obsidian` ─────────────────────────────────────────────
  const Platform = {
    isDesktop: false, isDesktopApp: false, isMobile: false, isMobileApp: false, isPhone: false, isTablet: false,
    isMacOS: false, isWin: false, isLinux: false, isIosApp: false, isAndroidApp: false, isSafari: false,
  };
  const debounce = (run, wait = 0, resetTimer = false) => {
    let timer;
    let last = [];
    const debounced = (...args) => {
      last = args;
      if (timer !== undefined && !resetTimer) return debounced;
      stopTimer(timer);
      timer = addTimer(() => ((timer = undefined), run(...last)), wait, [], false);
      return debounced;
    };
    debounced.cancel = () => (stopTimer(timer), (timer = undefined), debounced);
    debounced.run = () => (debounced.cancel(), run(...last));
    return debounced;
  };
  const noNetwork = () => Promise.reject(new Error('plugins have no access to the network in OneMark'));
  /** Code for old engines calls the class above it without `new`. */
  const callable = (Class) =>
    new Proxy(Class, { apply: (target, self, args) => Reflect.construct(target, args, self?.constructor ?? target) });
  const classes = {
    Plugin, Component, Events, Notice, Modal, SuggestModal, FuzzySuggestModal, PluginSettingTab, Setting, MarkdownView,
    Editor, TFile, TFolder, TAbstractFile,
  };
  const known = {
    ...Object.fromEntries(Object.entries(classes).map(([name, Class]) => [name, callable(Class)])),
    Platform, debounce, normalizePath, prepareFuzzySearch,
    getLanguage: () => 'en',
    prepareSimpleSearch: prepareFuzzySearch,
    apiVersion: '1.8.0',
    requireApiVersion: (version) => String(version).localeCompare('1.8.0', undefined, { numeric: true }) <= 0,
    addIcon: log, setIcon: log, setTooltip: log,
    request: noNetwork, requestUrl: noNetwork,
  };
  // A bundler copies the names that it sees. The others come from here, below
  // the object: many plugins extend a class that they use for one thing only.
  const others = new Proxy({}, {
    get(_target, name) {
      if (typeof name !== 'string' || !/^[a-zA-Z]/.test(name) || ['then', 'default', 'toJSON'].includes(name)) return undefined;
      if (name in Object.prototype) return Object.prototype[name];
      const lack = () => {
        missing.add(name);
        throw new Error(`this part needs ${name}`);
      };
      if (!/^[A-Z]/.test(name)) return lack;
      // The plugin may only want to register it. What it then calls has a name.
      const Lacking = class { constructor() { missing.add(name); } };
      Object.setPrototypeOf(Lacking.prototype, noting(name));
      return callable(Lacking);
    },
  });
  const obsidian = Object.setPrototypeOf(known, others);
  /** Stands for CodeMirror: everything works and nothing happens. */
  const inert = new Proxy(function () {}, {
    get: (_target, name) => {
      if (name === Symbol.toPrimitive) return () => '';
      if (name === Symbol.iterator) return () => [][Symbol.iterator]();
      return ['then', '__esModule'].includes(name) ? undefined : name === 'prototype' ? {} : inert;
    },
    apply: () => inert,
    construct: () => inert,
    getPrototypeOf: () => inertModule,
    set: () => true,
  });
  // A bundler copies the names of a module, and finds the rest below it.
  const inertModule = new Proxy({}, { get: (_target, name) => inert[name] });
  function require(name) {
    if (name === 'obsidian') return obsidian;
    if (/^@(?:codemirror|lezer)\//.test(name)) return inert;
    throw new Error(`it needs "${name}", which plugins do not get in OneMark`);
  }

  const world = globalThis;
  Object.assign(world, {
    window: world, self: world, activeWindow: world, app,
    setTimeout: (run, ms, ...args) => addTimer(run, ms, args, false),
    setInterval: (run, ms, ...args) => addTimer(run, ms, args, true),
    clearTimeout: stopTimer, clearInterval: stopTimer,
    requestAnimationFrame: (run) => addTimer(run, 16, [0], false), cancelAnimationFrame: stopTimer,
    performance: { now: () => Date.now() },
    structuredClone: (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value))),
    console: { log, info: log, debug: log, warn: log, error: log, table: log, time: log, timeEnd: log },
    createEl: (tag, options, then) => new El().createEl(tag, options, then),
    createDiv: (options, then) => new El().createDiv(options, then),
    createSpan: (options, then) => new El().createSpan(options, then),
    createFragment: (then) => { const node = new El(); then?.(node); return node; },
    addEventListener: log, removeEventListener: log,
  });
  world.document = world.activeDocument = withNotes('document', {
    createElement: (tag) => new El(tag), createDocumentFragment: () => new El(), createTextNode: (text) => String(text),
    body: new El('body'), head: new El('head'), documentElement: new El('html'),
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    addEventListener: log, removeEventListener: log,
  });

  // ── Messages from the page ────────────────────────────────────────────
  let plugin = null;
  const commandList = () => [...commands.values()].map(({ id, name }) => ({ id: String(id), name: String(name) }));
  let shownCommands = '';

  async function start({ manifest, code, files: list }) {
    try {
      takeFiles(list, true);
      const module = { exports: {} };
      new Function('module', 'exports', 'require', code)(module, module.exports, require);
      const Main = module.exports?.default ?? module.exports;
      if (typeof Main !== 'function') throw new Error('main.js holds no plugin');
      plugin = new Main(app, manifest);
      // Some plugins wait for the network here, and it never comes.
      const isLate = new Promise((resolve) => addTimer(resolve, 5000, [], false));
      await Promise.race([plugin.load(), isLate]);
      post({ type: 'started', commands: commandList(), hasSettings: tab !== null, ignored: [...ignored] });
      shownCommands = JSON.stringify(commandList());
    } catch (error) {
      post({ type: 'failed', message: explain(error) });
    }
  }
  async function runCommand(id) {
    const command = commands.get(id);
    if (!command) return;
    missing.clear();
    const { callback, checkCallback, editorCallback, editorCheckCallback } = command;
    const view = activeView();
    const no = (reason) => post({ type: 'unavailable', reason });
    if (editorCheckCallback || editorCallback) {
      if (!view) no('note');
      else if (editorCallback && !editorCheckCallback) await editorCallback(editor, view);
      else if (editorCheckCallback(true, editor, view) === false) no('now');
      else await editorCheckCallback(false, editor, view);
    } else if (checkCallback) {
      if (checkCallback(true)) await checkCallback(false);
      else no('now');
    } else await callback?.();
  }
  const handlers = {
    start: (message) => ((data = message.data), start(message)),
    run({ id, note }) {
      editor = note ? new Editor(note) : null;
      if (note) activePath = note.path;
      guard(() => runCommand(id));
    },
    files: ({ list }) => takeFiles(list, false),
    opened({ path }) {
      if (path !== activePath) editor = null;
      activePath = path;
      workspace.trigger('file-open', activeFile());
      workspace.trigger('active-leaf-change', leaf());
    },
    reply({ id, value, error }) {
      const call = waiting.get(id);
      waiting.delete(id);
      if (error !== undefined) call?.reject(new Error(error));
      else call?.resolve(value);
    },
    'open-settings'() {
      if (!tab) return;
      isSettingsOpen = true;
      shownRows = '';
      guard(() => (tab.containerEl.empty(), tab.display()));
    },
    'close-settings'() {
      isSettingsOpen = false;
      guard(() => tab?.hide());
    },
    set({ control, value }) {
      const target = shownControls[control];
      if (!target) return;
      if (target.kind !== 'button') target.value = target.inputEl.value = value;
      // The page shows this value already: only what the plugin changes goes back.
      shownRows = JSON.stringify(rowsOf(tab.containerEl));
      guard(() => target.changed?.(value));
    },
    find({ id, text }) {
      const list = openList;
      Promise.resolve()
        .then(() => list?.find(text) ?? [])
        .then((labels) => post({ type: 'found', id, labels }), (error) => (fail(error), post({ type: 'found', id, labels: [] })));
    },
    choose: ({ index }) => void guard(() => openList?.choose(index)),
    stop: () => plugin?.unload(),
  };

  return {
    receive: (json) => {
      const message = JSON.parse(json);
      handlers[message.type]?.(message);
    },
    fire: (id) => {
      const timer = timers.get(id);
      if (!timer) return;
      if (timer.isRepeating) startTimer(id, timer.ms);
      else timers.delete(id);
      guard(timer.run);
    },
    /** After each turn: what the plugin changed goes to the page. */
    flush: () => {
      if (editor?.isChanged) {
        editor.isChanged = false;
        post({ type: 'edit', session: editor.session, text: editor.text, ranges: editor.ranges });
      }
      if (isSettingsOpen) {
        const rows = JSON.stringify(rowsOf(tab.containerEl));
        if (rows !== shownRows) post({ type: 'settings', rows: JSON.parse(rows) });
        shownRows = rows;
      }
      const list = JSON.stringify(commandList());
      if (shownCommands !== '' && list !== shownCommands) post({ type: 'commands', commands: commandList() });
      if (shownCommands !== '') shownCommands = list;
    },
  };
};
