// @vitest-environment jsdom
import { loadNodeEngine } from '@onemark/engine/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createNotePreview, resolveRelative, toggleTask, type NotePreviewHooks } from '../src/note-preview.js';

let pane: HTMLElement;
let hooks: { [K in keyof NotePreviewHooks]: ReturnType<typeof vi.fn> };

beforeEach(() => {
  pane = document.createElement('div');
  document.body.replaceChildren(pane);
  hooks = {
    currentPath: vi.fn(() => 'docs/Note.md'),
    resolve: vi.fn(async (target: string) => (target === 'Plan' || target === 'Plan.md' ? 'docs/Plan.md' : null)),
    image: vi.fn(async (path: string) => (path === 'docs/assets/a b.png' ? 'data:image/png;base64,AA' : null)),
    openNote: vi.fn(),
    createNote: vi.fn(),
    openTag: vi.fn(),
  };
});

async function show(html: string): Promise<void> {
  pane.innerHTML = html;
  createNotePreview(pane, hooks as unknown as NotePreviewHooks).enhance(pane);
  await new Promise((resolve) => setTimeout(resolve, 0));
}
const click = async (selector: string): Promise<void> => {
  pane.querySelector<HTMLElement>(selector)!.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('links between notes', () => {
  it('turns a wikilink into a link that opens the note', async () => {
    await show('<p>See [[Plan#Goals|the plan]].</p>');
    expect(pane.textContent).toBe('See the plan.');
    await click('a.om-wikilink');
    expect(hooks.openNote).toHaveBeenCalledWith('docs/Plan.md', 'Goals');
  });

  it('marks a missing note and offers to create it', async () => {
    await show('<p>[[Nowhere]]</p>');
    expect(pane.querySelector('a')!.classList).toContain('om-wikilink--missing');
    await click('a');
    expect(hooks.createNote).toHaveBeenCalledWith('Nowhere');
  });

  it('opens relative Markdown links and leaves web links to the link policy', async () => {
    await show('<p><a href="Plan.md#top">a</a> <a id="web" href="https://x.dev/a.md">b</a></p>');
    await click('a');
    expect(hooks.openNote).toHaveBeenCalledWith('docs/Plan.md', 'top');
    pane.querySelector('#web')!.addEventListener('click', (e) => e.preventDefault());
    await click('#web');
    expect(hooks.openNote).toHaveBeenCalledTimes(1);
  });
});

describe('tags', () => {
  it('links tags in text only', async () => {
    await show('<p>#Work/Launch a#b #123 <code>#code</code> <a href="https://x.dev">#link</a></p>');
    expect([...pane.querySelectorAll('.om-tag')].map((t) => t.textContent)).toEqual(['#Work/Launch']);
    await click('.om-tag');
    expect(hooks.openTag).toHaveBeenCalledWith('work/launch');
  });

  it('never creates markup from the text of a note', async () => {
    await show('<p>[[&lt;img src=x onerror=alert(1)&gt;]] #a</p>');
    expect(pane.querySelector('img')).toBeNull();
    expect(pane.querySelector('a')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('images and headings', () => {
  it('loads images of the library, relative to the note', async () => {
    await show('<img src="assets/a%20b.png"><img src="https://x.dev/y.png"><img src="../../../z.png">');
    const [own, web, outside] = [...pane.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(own).toBe('data:image/png;base64,AA');
    expect(web).toBe('https://x.dev/y.png');
    expect(outside).toBe('../../../z.png');
  });

  it('scrolls to a heading through the id prefix of GitHub', async () => {
    await show('<a href="#my-part">x</a><h2 id="user-content-my-part">My part</h2>');
    const scroll = vi.fn();
    pane.querySelector('h2')!.scrollIntoView = scroll;
    await click('a');
    expect(scroll).toHaveBeenCalled();
  });

  it('resolves relative paths and refuses to leave the library', () => {
    expect(resolveRelative('a/b/n.md', '../c.md')).toBe('a/c.md');
    expect(resolveRelative('a/n.md', '/c.md')).toBe('c.md');
    expect(resolveRelative('n.md', '../c.md')).toBeNull();
  });
});

describe('tasks', () => {
  it('ticks the right task and changes nothing else', async () => {
    const engine = await loadNodeEngine();
    const source = '```\n- [ ] code\n```\n\n- [ ] one\n  - [x] two [ ]\n';
    expect(await toggleTask(engine, source, 0)).toBe(source.replace('- [ ] one', '- [x] one'));
    expect(await toggleTask(engine, source, 1)).toBe(source.replace('- [x] two', '- [ ] two'));
    expect(await toggleTask(engine, source, 9)).toBeNull();
  });

  it('uses the classes of GitHub, which hide the bullet', async () => {
    await show('<ul><li><input type="checkbox" disabled> a</li></ul>');
    expect(pane.querySelector('li')!.className).toBe('task-list-item');
    expect(pane.querySelector('ul')!.className).toBe('contains-task-list');
    expect(pane.querySelector('input')!.disabled).toBe(false);
  });
});
