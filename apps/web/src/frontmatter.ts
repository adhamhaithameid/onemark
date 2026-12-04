/**
 * Frontmatter panel and standalone-HTML export (onemark-76u.9).
 *
 * The panel edits flat `key: value` pairs inside an EXISTING frontmatter
 * block. Nested YAML is left untouched: only lines matching `key: value`
 * are surfaced as form rows, and appends go to the end of the block, so a
 * hand-written complex frontmatter never gets restructured behind the
 * writer's back.
 *
 * `buildStandaloneHtml` wraps the already-rendered, already-sanitised
 * preview body (the same HTML the Read view shows — sanitiser fail-closed
 * per ADR-0022) into a self-contained document with the theme CSS inlined.
 * PDF is the browser's print of the preview under a print stylesheet — no
 * new dependency.
 */

/** Flat key/value pairs of the leading `---` block, or null. */
export function parseFrontmatter(doc: string): { key: string; value: string }[] | null {
  if (!doc.startsWith('---\n')) return null;
  const end = doc.indexOf('\n---', 4);
  if (end < 0) return null;
  const block = doc.slice(4, end);
  const pairs: { key: string; value: string }[] = [];
  for (const line of block.split('\n')) {
    const m = /^([A-Za-z0-9_-]+): *(.*)$/.exec(line);
    if (m) pairs.push({ key: m[1]!, value: m[2]! });
  }
  return pairs;
}

/**
 * Set `key` to `value` inside the frontmatter block: rewrite the existing
 * line, or append at the end of the block. Returns the new document, or
 * null when there is no closed frontmatter block (never creates one).
 */
export function setFrontmatterValue(doc: string, key: string, value: string): string | null {
  if (!doc.startsWith('---\n')) return null;
  const end = doc.indexOf('\n---', 4);
  if (end < 0) return null;
  const blockEnd = end + 1; // position of the closing '---'
  const block = doc.slice(4, end);
  const lines = block.split('\n');
  const re = new RegExp(`^(${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}): *(.*)$`);
  let rewritten = false;
  const next = lines.map((line) => {
    if (!rewritten && re.test(line)) {
      rewritten = true;
      return `${key}: ${value}`;
    }
    return line;
  });
  if (!rewritten) next.push(`${key}: ${value}`);
  // The '\n' before the closing '---' belongs to the separator, not the
  // block — put it back after the joined lines.
  return `${doc.slice(0, 4)}${next.join('\n')}\n${doc.slice(blockEnd)}`;
}

/** A self-contained HTML document around the rendered preview body. */
export function buildStandaloneHtml(bodyHtml: string, css: string, title: string): string {
  const safeTitle = title.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    `<title>${safeTitle}</title>`,
    `<style>\n${css}\n</style>`,
    '</head>',
    '<body>',
    `<article class="markdown-body">\n${bodyHtml}\n</article>`,
    '</body>',
    '</html>',
  ].join('\n');
}

/**
 * The frontmatter panel: one labeled input per flat key, plus an add-key
 * row. Every edit dispatches a one-line document change through `apply`
 * (the workspace's edit seam), so dirty state, autosave and undo behave
 * exactly like typing. `refresh()` re-syncs the rows after an outside
 * document change; it is skipped while the writer edits the panel itself
 * (the workspace decides), so focus never jumps.
 */
export function createFrontmatterPanel(
  doc: () => string,
  apply: (next: string) => void,
): { el: HTMLElement; refresh: () => void } {
  const panel = document.createElement('div');
  panel.className = 'onemark-frontmatter';
  const render = (): void => {
    if (panel.contains(document.activeElement)) return; // never steal focus
    const pairs = parseFrontmatter(doc());
    panel.replaceChildren();
    if (!pairs) return;
    const label = document.createElement('div');
    label.className = 'onemark-frontmatter-title';
    label.textContent = 'Frontmatter';
    panel.append(label);
    for (const { key, value } of pairs) {
      const row = document.createElement('label');
      row.className = 'onemark-frontmatter-row';
      const span = document.createElement('span');
      span.textContent = key;
      const input = document.createElement('input');
      input.dataset['key'] = key;
      input.value = value;
      input.addEventListener('input', () => {
        const next = setFrontmatterValue(doc(), key, input.value);
        if (next !== null) apply(next);
      });
      row.append(span, input);
      panel.append(row);
    }
    const add = document.createElement('div');
    add.className = 'onemark-frontmatter-row onemark-frontmatter-add';
    const keyInput = document.createElement('input');
    keyInput.placeholder = 'key';
    const valueInput = document.createElement('input');
    valueInput.placeholder = 'value';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Add';
    button.addEventListener('click', () => {
      const keyName = keyInput.value.trim();
      if (!keyName) return;
      const next = setFrontmatterValue(doc(), keyName, valueInput.value);
      if (next !== null) apply(next);
    });
    add.append(keyInput, valueInput, button);
    panel.append(add);
  };
  render();
  return { el: panel, refresh: render };
}
