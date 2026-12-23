// @vitest-environment jsdom
import { loadNodeEngine } from '@onemark/engine/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { applyPictureTheme, createNotePreview, resolveRelative, scrollToHeading, toggleTask, type NotePreviewHooks } from '../src/note-preview.js';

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
    findFile: vi.fn(async (name: string) => (name === 'cat.png' ? 'pics/cat.png' : null)),
    note: vi.fn(async () => 'embedded'),
    draw: vi.fn(async () => Object.assign(document.createElement('div'), { innerHTML: '<p><a href="Other.md">o</a></p>' })),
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

describe('links that are not ours', () => {
  it.each(['', '#', '//x.dev/a.md', 'HTTPS://x.dev/a.md', 'mailto:a@x.dev', 'photo.png', 'a.md.zip', '%zz.md'])(
    'leaves "%s" alone',
    async (href) => {
      await show('<p><a>x</a></p>');
      const link = pane.querySelector('a')!;
      if (href) link.setAttribute('href', href);
      const outside = vi.fn((e: Event) => e.preventDefault());
      pane.addEventListener('click', outside);
      await click('a');
      expect(outside).toHaveBeenCalledTimes(1);
      expect(hooks.openNote).not.toHaveBeenCalled();
      expect(hooks.createNote).not.toHaveBeenCalled();
    },
  );

  it('handles its own click before the link policy sees it', async () => {
    await show('<p><a href="Plan.md">x</a></p>');
    const outside = vi.fn();
    pane.addEventListener('click', outside);
    await click('a');
    expect(outside).not.toHaveBeenCalled();
    expect(hooks.openNote).toHaveBeenCalledWith('docs/Plan.md', undefined);
  });

  it('ignores the other mouse buttons, plain text, and everything after destroy', async () => {
    pane.innerHTML = '<p>[[Plan]] text</p>';
    const preview = createNotePreview(pane, hooks as unknown as NotePreviewHooks);
    preview.enhance(pane);
    const link = pane.querySelector('a')!;
    expect(link.classList).not.toContain('om-wikilink--missing');
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 1 }));
    pane.querySelector('p')!.click();
    preview.destroy();
    link.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hooks.openNote).not.toHaveBeenCalled();
  });

  it('trims the name in a wikilink', async () => {
    await show('<p>[[ Plan ]]</p>');
    await click('a');
    expect(hooks.openNote).toHaveBeenCalledWith('docs/Plan.md', undefined);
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

  it.each([
    ['My%20Part', 'user-content-my-part'],
    [' two   words ', 'user-content-two-words'],
    ['100%', '100%'],
  ])('finds the heading for "%s"', (link, id) => {
    pane.innerHTML = '<h1 id="first">a</h1><h2>b</h2>';
    const heading = pane.querySelector('h2')!;
    heading.id = id;
    const scroll = vi.fn();
    heading.scrollIntoView = scroll;
    pane.querySelector('h1')!.scrollIntoView = () => expect.unreachable('scrolled to another heading');
    scrollToHeading(pane, link);
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
    scrollToHeading(pane, 'missing'); // nothing to do, no error
  });

  it('skips empty and dot segments', () => {
    expect(resolveRelative('a/n.md', './/b/./c.md')).toBe('a/b/c.md');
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
    expect(await toggleTask(engine, 'no tasks', 0)).toBeNull();
  });

  it('leaves boxes alone in a part of a long page, where the position is unknown', async () => {
    const part = document.createElement('div');
    part.innerHTML = '<input type="checkbox">';
    pane.append(part);
    createNotePreview(pane, hooks as unknown as NotePreviewHooks).enhance(part);
    expect(part.querySelector('input')!.disabled).toBe(true);
    expect(part.querySelector('input')!.getAttribute('aria-label')).toBe('Task');
  });

  it('names each box after its own task', async () => {
    await show('<ul><li><input type="checkbox"> Buy <b>milk</b><ul><li><input type="checkbox"> oat</li></ul></li></ul>');
    expect([...pane.querySelectorAll('input')].map((i) => i.getAttribute('aria-label'))).toEqual(['Buy milk', 'oat']);
  });

  it('uses the classes of GitHub, which hide the bullet', async () => {
    await show('<ul><li><input type="checkbox" disabled> a</li></ul>');
    expect(pane.querySelector('li')!.className).toBe('task-list-item');
    expect(pane.querySelector('ul')!.className).toBe('contains-task-list');
    expect(pane.querySelector('input')!.disabled).toBe(false);
  });
});

describe('pictures with a light and a dark version', () => {
  const html =
    '<picture><source media="(prefers-color-scheme: dark)" srcset="assets/a%20b.png 1x, https://x.dev/d.png 2x">' +
    '<source media="(prefers-color-scheme:light) and (min-width: 600px)" srcset="l.png"><img src="l.png"></picture>';

  it.each([
    ['dark', '(min-width: 0px)', '(max-width: 0px) and (min-width: 600px)'],
    ['light', '(max-width: 0px)', '(min-width: 0px) and (min-width: 600px)'],
  ] as const)('follows the %s theme of the app', (theme, first, second) => {
    pane.innerHTML = html;
    applyPictureTheme(pane, theme);
    expect([...pane.querySelectorAll('source')].map((source) => source.media)).toEqual([first, second]);
  });

  it('loads the versions that are files of the library', async () => {
    await show(html);
    expect(pane.querySelector('source')!.srcset).toBe('data:image/png;base64,AA 1x, https://x.dev/d.png 2x');
  });
});

describe('embeds in the page', () => {
  it('open links from the folder of the embedded note', async () => {
    await show('<p>![[Plan]]</p>');
    await vi.waitFor(() => expect(pane.querySelector('.om-embed')).toBeTruthy());
    await click('.om-embed p a');
    expect(hooks.resolve).toHaveBeenLastCalledWith('Other.md', 'docs/Plan.md');
    await click('.om-embed-title');
    expect(hooks.openNote).toHaveBeenCalledWith('docs/Plan.md', undefined);
  });

  it('find a picture by its name in the whole library', async () => {
    hooks.image.mockImplementation(async (path: string) => (path === 'pics/cat.png' ? 'data:image/png;base64,AA' : null));
    await show('<p>![[cat.png|My cat]]</p>');
    await vi.waitFor(() => expect(pane.querySelector('img')?.alt).toBe('My cat'));
    expect(hooks.image.mock.calls.map(([path]) => path)).toEqual(['docs/cat.png', 'cat.png', 'pics/cat.png']);
  });
});
