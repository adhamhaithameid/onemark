/**
 * The part of Obsidian's plugin API that OneMark has, written for the inside
 * of the sandbox (ADR-0037). This file never runs in the page: QuickJS runs
 * it, next to the code of one plugin, and the plugin can change all of it.
 * So nothing here protects anything. The page checks every message again.
 *
 * `send` and `startTimer` are the only two ways out; `library` gives the text
 * of a library that the app ships, and `askIntl` answers for `Intl`. The value of this file is a function that
 * gives back the three ways in.
 */
(send, startTimer, library, askIntl) => {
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
      this.checked = false;
      this.type = options?.type ?? '';
      this.placeholder = options?.placeholder ?? '';
      this.listeners = [];
      this.parentElement = null;
      if (options?.value !== undefined) this.value = options.value;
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
    addEventListener(name, run) { this.listeners.push([name, run]); }
    onClickEvent(run) { this.addEventListener('click', run); }
    click() { this.fire('click'); }
    fire(name) {
      const event = { type: name, target: this, currentTarget: this, key: '', preventDefault: log, stopPropagation: log };
      guard(() => this[`on${name}`]?.(event));
      for (const [wanted, run] of this.listeners) if (wanted === name) guard(() => run(event));
    }
  }
  for (const name of [
    'addClass', 'addClasses', 'removeClass', 'toggleClass', 'setAttribute', 'setAttr', 'setAttrs', 'removeAttribute',
    'removeEventListener', 'focus', 'blur', 'show', 'hide', 'toggle', 'setCssStyles',
    'setCssProps', 'on', 'off', 'scrollIntoView', 'select',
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

  /** The last text of each note that the plugin has seen. */
  const seenTexts = new Map();
  async function readNote(file) {
    const text = await call('read', pathOf(file));
    seenTexts.set(pathOf(file), text);
    return text;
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
    read: readNote,
    cachedRead: readNote,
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
  /** Files by their path. It reaches the same notes as the vault, and no others. */
  vault.adapter = withNotes('vault.adapter', {
    getName: () => 'OneMark',
    exists: async (path) => files.has(normalizePath(path)) || folders.has(normalizePath(path)),
    async stat(path) {
      const clean = normalizePath(path);
      if (files.has(clean)) return { type: 'file', ...files.get(clean).stat };
      return folders.has(clean) ? { type: 'folder', size: 0, ctime: 0, mtime: 0 } : null;
    },
    async list(path) {
      const children = folderAt(normalizePath(path))?.children ?? [];
      return {
        files: children.filter((child) => child instanceof TFile).map((child) => child.path),
        folders: children.filter((child) => child instanceof TFolder).map((child) => child.path),
      };
    },
    read: (path) => readNote(normalizePath(path)),
    async write(path, text) {
      const clean = normalizePath(path);
      await (files.has(clean) ? vault.modify(clean, text) : vault.create(clean, text));
    },
    append: (path, text) => vault.append(normalizePath(path), text),
    async mkdir(path) { await vault.createFolder(path); },
    remove: (path) => call('trash', normalizePath(path)),
  });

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
    containerEl: new El(),
    openLinkText: (path) => call('open', String(path).replace(/#.*$/, '')),
  });
  /**
   * What stands in a note. Obsidian answers at once, and so must this: it
   * knows the open note and the notes that the plugin has read. For others the
   * answer is null, as in Obsidian before it has read a note.
   */
  function outline(text) {
    const cache = {};
    const add = (name, entry) => (cache[name] ??= []).push(entry);
    const lines = text.split('\n');
    let offset = 0;
    let fence = '';
    let first = 0;
    const spot = (line, from, to) => ({
      start: { line, col: from, offset: offset + from },
      end: { line, col: to, offset: offset + to },
    });
    if (lines[0] === '---') {
      const end = lines.indexOf('---', 1);
      if (end > 0) {
        cache.frontmatter = parseYaml(lines.slice(1, end).join('\n')) ?? {};
        const length = lines.slice(0, end + 1).join('\n').length;
        cache.frontmatterPosition = { start: { line: 0, col: 0, offset: 0 }, end: { line: end, col: 3, offset: length } };
        first = end + 1;
        offset = length + 1;
      }
    }
    for (let i = first; i < lines.length; offset += lines[i].length + 1, i++) {
      const line = lines[i];
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark && (fence === '' || (mark[0] === fence[0] && mark.length >= fence.length))) {
        fence = fence === '' ? mark : '';
        continue;
      }
      if (fence !== '') continue;
      const heading = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(line);
      if (heading) add('headings', { heading: heading[2], level: heading[1].length, position: spot(i, 0, line.length) });
      const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[(.)\]\s)?/.exec(line);
      if (item) add('listItems', { ...(item[2] === undefined ? {} : { task: item[2] }), parent: -1, position: spot(i, item[1].length, line.length) });
      // Code holds no links and no tags; the places stay.
      const clean = line.replace(/`[^`]*`/g, (code) => ' '.repeat(code.length));
      for (const match of clean.matchAll(/(!?)\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g)) {
        const place = spot(i, match.index, match.index + match[0].length);
        add(match[1] ? 'embeds' : 'links', { link: match[2], original: match[0], displayText: match[3] ?? match[2], position: place });
      }
      for (const match of clean.matchAll(/(?<=^|\s)#[\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*/gu)) {
        add('tags', { tag: match[0], position: spot(i, match.index, match.index + match[0].length) });
      }
    }
    return cache;
  }
  /** The simple YAML of the top of a note: names, texts, numbers and lists. */
  function parseYaml(text) {
    const value = (raw) => {
      const word = raw.trim();
      const quoted = /^(["'])(.*)\1$/.exec(word);
      if (quoted) return quoted[2];
      if (/^\[.*\]$/.test(word)) return word.slice(1, -1).split(',').filter((part) => part.trim() !== '').map(value);
      if (word === '' || word === 'null' || word === '~') return null;
      if (word === 'true' || word === 'false') return word === 'true';
      return /^-?\d+(?:\.\d+)?$/.test(word) ? Number(word) : word;
    };
    const found = {};
    let list = null;
    for (const line of text.split('\n')) {
      const item = /^\s*-\s+(.*)$/.exec(line);
      const entry = /^([^\s#:][^:]*):(?:\s+(.*))?$/.exec(line);
      if (item && list !== null) (found[list] = Array.isArray(found[list]) ? found[list] : []).push(value(item[1]));
      else if (entry) found[(list = entry[1].trim())] = value(entry[2] ?? '');
    }
    return Object.keys(found).length === 0 ? null : found;
  }
  function fileCache(file) {
    const path = file ? pathOf(file) : '';
    const text = editor && path === activePath ? editor.text : seenTexts.get(path);
    return text === undefined ? null : outline(text);
  }
  function linkedFile(link, from = '') {
    const target = normalizePath(link.replace(/[#|].*$/, '')).toLowerCase();
    if (target === '/') return files.get(from) ?? null;
    const fits = (path) => [path, path.replace(/\.[^.]*$/, '')].some((name) => name === target || name.endsWith(`/${target}`));
    const found = [...files.values()].filter((file) => fits(file.path.toLowerCase()));
    return found.sort((a, b) => a.path.length - b.path.length)[0] ?? null;
  }
  const metadataCache = part('metadataCache', {
    getFileCache: fileCache,
    getCache: fileCache,
    getFirstLinkpathDest: linkedFile,
    fileToLinktext: (file) => (linkedFile(file.basename) === file ? file.basename : file.path.replace(/\.md$/, '')),
    resolvedLinks: {},
    unresolvedLinks: {},
  });
  const fileManager = withNotes('fileManager', { trashFile: (file) => call('trash', pathOf(file)) });
  const local = new Map();
  const app = withNotes('app', {
    vault, workspace, metadataCache, fileManager, isMobile: false,
    loadLocalStorage: (key) => local.get(key) ?? null,
    saveLocalStorage: (key, value) => void local.set(key, value),
    isDarkMode: () => false,
    getTheme: () => '',
    commands: withNotes('app.commands', {
      get commands() { return Object.fromEntries(commands); },
      listCommands: () => [...commands.values()],
      findCommand: (id) => commands.get(id),
      removeCommand: (id) => void commands.delete(id),
    }),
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

  /** A field that the plugin made itself, without `Setting`. */
  function controlOfElement(node) {
    const kinds = { BUTTON: 'button', TEXTAREA: 'textarea', SELECT: 'dropdown', INPUT: node.type === 'checkbox' ? 'toggle' : 'text' };
    const control = new Control(kinds[node.tagName]);
    control.inputEl = node;
    control.label = node.textContent;
    control.placeholder = node.placeholder;
    if (control.kind === 'dropdown') for (const option of node.children) control.addOption(option.value || option.textContent, option.textContent);
    control.value = control.kind === 'toggle' ? node.checked : node.value;
    control.changed = (value) => {
      if (control.kind === 'button') return node.fire('click');
      node.checked = value === true;
      node.fire('input');
      node.fire('change');
    };
    return control;
  }
  const isField = (node) => /^(?:BUTTON|TEXTAREA|SELECT|INPUT)$/.test(node.tagName);

  const surfaces = new Map();
  /** A page of rows that the app draws: the settings, or a window. */
  function surface(name, root) {
    /** The controls on the screen; the page names one by its place. */
    let controls = [];
    let shown = '';
    const read = () => {
      controls = [];
      return rowsOf(root, controls);
    };
    const self = {
      isOpen: false,
      set(at, value) {
        const target = controls[at];
        if (!target) return;
        if (target.kind !== 'button') target.value = target.inputEl.value = value;
        // The page shows this value already: only what the plugin changes goes back.
        if (target.inputEl.tagName === 'INPUT') target.inputEl.checked = value === true;
        shown = JSON.stringify(read());
        guard(() => target.changed?.(value));
      },
      flush() {
        if (!self.isOpen) return;
        const rows = read();
        const json = JSON.stringify(rows);
        if (json !== shown) post({ type: 'rows', surface: name, rows });
        shown = json;
      },
    };
    surfaces.set(name, self);
    return self;
  }
  function rowsOf(root, shownControls) {
    const rows = [];
    const show = (control) => {
      shownControls.push(control);
      const { kind, value, placeholder, options, label, icon, tooltip, limits } = control;
      return { id: shownControls.length - 1, kind, value, placeholder, options, label: label || tooltip || icon || '', limits };
    };
    const visit = (node) => {
      if (!(node instanceof El)) {
        if (node.trim() !== '') rows.push({ kind: 'text', text: node });
      } else if (node.setting) {
        const { nameEl, descEl, controls, isHeading } = node.setting;
        rows.push({
          kind: isHeading ? 'heading' : 'setting',
          text: nameEl.textContent,
          detail: descEl.textContent,
          controls: controls.map(show),
        });
      } else if (isField(node)) rows.push({ kind: 'setting', text: '', detail: '', controls: [show(controlOfElement(node))] });
      else if (/^H[1-6]$/.test(node.tagName)) rows.push({ kind: 'heading', text: node.textContent, detail: '', controls: [] });
      else if (node.nodes.some((child) => child instanceof El && holdsSetting(child))) node.nodes.forEach(visit);
      else if (node.textContent.trim() !== '') rows.push({ kind: 'text', text: node.textContent });
    };
    root.nodes.forEach(visit);
    return rows;
  }
  const holdsSetting = (node) => node.setting !== undefined || isField(node) || node.children.some(holdsSetting);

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
  let openWindow = null;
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
    /** A window with the same rows as a settings page. */
    open() {
      openWindow?.closed();
      openWindow = this;
      this.surface = surface('window', this.contentEl);
      post({ type: 'window', title: '' });
      guard(() => this.onOpen());
      this.surface.isOpen = true;
      const title = this.titleEl.textContent;
      if (title !== '') post({ type: 'window-title', title });
    }
    close() {
      if (openWindow !== this) return;
      post({ type: 'window-close' });
      this.closed();
    }
    closed() {
      if (openWindow === this) openWindow = null;
      if (this.surface) this.surface.isOpen = false;
      guard(() => this.onClose());
    }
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
  /** The menu of a plugin is a list to choose from. */
  class Menu extends Modal {
    constructor() {
      super(app);
      this.items = [];
    }
    addItem(run) {
      const item = { title: '', run: log };
      const builder = new Proxy({
        setTitle: (text) => ((item.title = text instanceof El ? text.textContent : String(text)), builder),
        onClick: (click) => ((item.run = click), builder),
        setSubmenu: () => this,
      }, { get: (target, name) => target[name] ?? (() => builder) });
      this.items.push(item);
      run(builder);
      return this;
    }
    addSeparator() { return this; }
    setNoIcon() { return this; }
    setUseNativeMenu() { return this; }
    showAtMouseEvent() { return this.showAtPosition(); }
    showAtPosition() {
      openList = this;
      post({ type: 'list', placeholder: '' });
      return this;
    }
    hide() { return this; }
    async find(text) {
      this.found = this.items.filter((item) => item.title.toLowerCase().includes(text.toLowerCase()));
      return this.found.map((item) => item.title);
    }
    choose(index) { this.found?.[index]?.run({ preventDefault: log }); }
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
  /** Suggestions while the user writes: a plugin can make one, and nothing asks it. */
  class EditorSuggest extends Modal {
    constructor(appOfPlugin) {
      super(appOfPlugin);
      this.context = null;
      this.limit = 100;
    }
    setInstructions() {}
    onSelect() { return this; }
    setValue() {}
    getValue() { return ''; }
    open() {}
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
  /** The app ships this library, and only a plugin that asks for it pays for it. */
  let momentLibrary;
  function moment() {
    if (!momentLibrary) {
      const module = { exports: {} };
      new Function('module', 'exports', library('moment'))(module, module.exports);
      momentLibrary = module.exports;
    }
    return momentLibrary;
  }
  const noNetwork = () => Promise.reject(new Error('plugins have no access to the network in OneMark'));
  /** Code for old engines calls the class above it without `new`. */
  const callable = (Class) =>
    new Proxy(Class, { apply: (target, self, args) => Reflect.construct(target, args, self?.constructor ?? target) });
  const classes = {
    Plugin, Component, Events, Notice, Modal, SuggestModal, FuzzySuggestModal, PluginSettingTab, Setting, MarkdownView,
    Editor, TFile, TFolder, TAbstractFile, Menu,
  };
  const known = {
    ...Object.fromEntries(Object.entries(classes).map(([name, Class]) => [name, callable(Class)])),
    Platform, debounce, normalizePath, prepareFuzzySearch,
    getLanguage: () => 'en',
    get moment() { return moment(); },
    parseYaml,
    getIconIds: () => [], getIcon: () => null,
    EditorSuggest: callable(EditorSuggest), AbstractInputSuggest: callable(EditorSuggest),
    getAllTags: (cache) => (cache.tags ?? []).map(({ tag }) => tag),
    parseLinktext: (link) => ({ path: link.replace(/#.*$/, ''), subpath: /#.*$/.exec(link)?.[0] ?? '' }),
    getLinkpath: (link) => link.replace(/#.*$/, ''),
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
  /** The module `path` of Node. It works on text only. */
  const paths = {
    sep: '/', delimiter: ':',
    normalize(path) {
      const parts = [];
      for (const part of path.split('/')) {
        if (part === '..' && parts.length > 0 && parts.at(-1) !== '..') parts.pop();
        else if (part === '..' && !path.startsWith('/')) parts.push(part);
        else if (!['', '.', '..'].includes(part)) parts.push(part);
      }
      return (path.startsWith('/') ? '/' : '') + parts.join('/') || '.';
    },
    join: (...parts) => paths.normalize(parts.filter(Boolean).join('/')),
    resolve: (...parts) => parts.reduce((path, part) => (part.startsWith('/') ? paths.normalize(part) : paths.join(path, part)), '/'),
    isAbsolute: (path) => path.startsWith('/'),
    dirname: (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) || '/' : '.'),
    basename(path, ending = '') {
      const name = path.replace(/\/+$/, '').split('/').pop();
      return ending !== '' && name !== ending && name.endsWith(ending) ? name.slice(0, -ending.length) : name;
    },
    extname: (path) => /[^/](\.[^./]*)$/.exec(path)?.[1] ?? '',
    relative(from, to) {
      const [a, b] = [paths.resolve(from), paths.resolve(to)].map((path) => path.split('/').filter(Boolean));
      let same = 0;
      while (same < a.length && a[same] === b[same]) same++;
      return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/');
    },
  };
  paths.posix = paths;
  function require(name) {
    if (name === 'obsidian') return obsidian;
    if (/^@(?:codemirror|lezer)\//.test(name)) return inert;
    if (name === 'moment') return moment();
    if (/^(?:node:)?path(?:\/posix)?$/.test(name)) return paths;
    throw new Error(`it needs "${name}", which plugins do not get in OneMark`);
  }

  /** Texts as bytes, in UTF-8. */
  class TextEncoder {
    get encoding() { return 'utf-8'; }
    encode(text = '') {
      const parts = encodeURIComponent(String(text).toWellFormed()).match(/%..|[^%]/g) ?? [];
      return Uint8Array.from(parts, (part) => (part.length === 3 ? parseInt(part.slice(1), 16) : part.charCodeAt(0)));
    }
  }
  class TextDecoder {
    get encoding() { return 'utf-8'; }
    decode(bytes = new Uint8Array()) {
      const list = ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
      return decodeURIComponent(Array.from(list, (byte) => `%${byte.toString(16).padStart(2, '0')}`).join(''));
    }
  }
  // ── Languages ─────────────────────────────────────────────────────────
  const Intl = {};
  for (const name of ['Collator', 'DateTimeFormat', 'ListFormat', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat']) {
    const isDate = name === 'DateTimeFormat';
    // A date is a number for the bridge, and no date means now.
    const plain = (args) => (isDate ? [args[0] === undefined ? Date.now() : Number(args[0])] : args.map((arg) => (arg?.[Symbol.iterator] && typeof arg !== 'string' ? [...arg] : arg)));
    // Plugins call it with `new` and without.
    Intl[name] = function Format(locales, options) {
      const ask = (method, args) => JSON.parse(askIntl(JSON.stringify([name, locales ?? null, options ?? null, method, args])));
      const self = { resolvedOptions: () => ask('resolvedOptions', []) };
      for (const method of ['compare', 'format', 'formatToParts', 'select']) self[method] = (...args) => ask(method, plain(args));
      self.resolvedOptions(); // wrong options fail here, as they should
      return self;
    };
    Intl[name].supportedLocalesOf = (locales) => [locales ?? []].flat();
  }
  // The engine has these too, but it ignores the language and the options.
  const { localeCompare } = String.prototype;
  const dates = (locales, options, base) => new Intl.DateTimeFormat(locales, { ...base, ...options });
  const own = (target, members) => {
    for (const [name, value] of Object.entries(members)) Object.defineProperty(target, name, { value, writable: true, configurable: true });
  };
  own(String.prototype, {
    localeCompare(other, locales, options) {
      if (locales === undefined && options === undefined) return localeCompare.call(this, other);
      return new Intl.Collator(locales, options).compare(String(this), String(other));
    },
  });
  own(Number.prototype, { toLocaleString(locales, options) { return new Intl.NumberFormat(locales, options).format(Number(this)); } });
  const hasPart = (options, names) => names.some((name) => options?.[name] !== undefined);
  const DAY = { year: 'numeric', month: 'numeric', day: 'numeric' };
  const TIME = { hour: 'numeric', minute: 'numeric', second: 'numeric' };
  const dayParts = ['weekday', 'year', 'month', 'day', 'dateStyle'];
  const timeParts = ['hour', 'minute', 'second', 'timeStyle', 'dayPeriod', 'fractionalSecondDigits'];
  own(Date.prototype, {
    toLocaleDateString(locales, options) { return dates(locales, options, hasPart(options, dayParts) ? {} : DAY).format(this); },
    toLocaleTimeString(locales, options) { return dates(locales, options, hasPart(options, timeParts) ? {} : TIME).format(this); },
    toLocaleString(locales, options) {
      return dates(locales, options, hasPart(options, [...dayParts, ...timeParts]) ? {} : { ...DAY, ...TIME }).format(this);
    },
  });

  const world = globalThis;
  Object.assign(world, {
    window: world, self: world, activeWindow: world, app,
    setTimeout: (run, ms, ...args) => addTimer(run, ms, args, false),
    setInterval: (run, ms, ...args) => addTimer(run, ms, args, true),
    clearTimeout: stopTimer, clearInterval: stopTimer,
    requestAnimationFrame: (run) => addTimer(run, 16, [0], false), cancelAnimationFrame: stopTimer,
    performance: { now: () => Date.now() },
    TextEncoder, TextDecoder, Intl,
    navigator: { userAgent: 'OneMark', platform: '', language: 'en', languages: ['en'], onLine: false },
    process: { env: {}, platform: 'browser', versions: {}, argv: [], nextTick: (run, ...args) => void Promise.resolve().then(() => run(...args)) },
    queueMicrotask: (run) => void Promise.resolve().then(run),
    structuredClone: (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value))),
    console: { log, info: log, debug: log, warn: log, error: log, table: log, time: log, timeEnd: log },
    createEl: (tag, options, then) => new El().createEl(tag, options, then),
    createDiv: (options, then) => new El().createDiv(options, then),
    createSpan: (options, then) => new El().createSpan(options, then),
    createFragment: (then) => { const node = new El(); then?.(node); return node; },
    addEventListener: log, removeEventListener: log,
  });
  Object.defineProperty(world, 'moment', { get: moment, set: log, configurable: true });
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
      surface('settings', tab.containerEl).isOpen = true;
      guard(() => (tab.containerEl.empty(), tab.display()));
    },
    'close-settings'() {
      surfaces.delete('settings');
      guard(() => tab?.hide());
    },
    'window-closed': () => openWindow?.closed(),
    set: ({ surface: name, control, value }) => surfaces.get(name)?.set(control, value),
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
      for (const shown of surfaces.values()) shown.flush();
      const list = JSON.stringify(commandList());
      if (shownCommands !== '' && list !== shownCommands) post({ type: 'commands', commands: commandList() });
      if (shownCommands !== '') shownCommands = list;
    },
  };
};
