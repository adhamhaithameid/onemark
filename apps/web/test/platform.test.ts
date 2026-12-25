// @vitest-environment jsdom
/** The two hosts: what the app gets from Tauri, and from a browser without storage. */
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { browserHost, shellHost } from '../src/platform.js';

vi.mock('@tauri-apps/plugin-fs', () => ({ watchImmediate: vi.fn(async () => () => {}) }));

type Answers = Record<string, (args: Record<string, unknown>) => unknown>;

function tauri(answers: Answers) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    calls.push([command, args]);
    return answers[command]?.(args) ?? null;
  });
  (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'] = { invoke };
  return calls;
}
const launch = (over: object) => ({ root: null, file: null, canPickFolder: true, recentFolders: [], ...over });
const ask = async (): Promise<string> => '[]';

afterEach(() => {
  delete (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'];
});

describe('the Tauri host', () => {
  it('opens the folder that Rust remembers, and names the library after it', async () => {
    const calls = tauri({ library_launch: () => launch({ root: '/Users/me/notes', recentFolders: ['/Users/me/notes'] }) });
    const host = await shellHost(ask);
    expect(host.library).toMatchObject({ id: '/Users/me/notes', name: 'notes' });
    expect(host.library.watch).toBeDefined();
    await host.library.index.refresh();
    expect(calls).toContainEqual(['library_index_folder', { root: '/Users/me/notes' }]);
    expect(host.menu(() => {}, () => {}).map((item) => item.label)).toEqual(['Open folder…', 'Open file…', 'Add Markdown files…', 'me/notes']);
  });

  it('asks for a folder when there is none, and says where notes go', async () => {
    tauri({ library_launch: () => launch({}), library_pick: () => '/picked' });
    const host = await shellHost(ask);
    expect(host.library.notice).toContain('Your notes are files in a folder');
    const used = vi.fn();
    host.menu(used, () => {})[0]!.run();
    await vi.waitFor(() => expect(used).toHaveBeenCalledWith(expect.objectContaining({ id: '/picked' })));
  });

  it('makes a first folder with a welcome note, and opens it', async () => {
    const calls = tauri({
      library_launch: () => launch({}), library_begin: () => '/docs/OneMark',
      library_list_tree: () => [], library_list_dir: () => [], library_exists: () => false, library_stat: () => [1, 1],
    });
    const host = await shellHost(ask);
    const used = vi.fn();
    host.menu(used, () => {});
    await host.library.begin!();
    expect(used).toHaveBeenCalledWith(expect.objectContaining({ id: '/docs/OneMark', name: 'OneMark' }));
    expect(calls.find(([name]) => name === 'library_write')?.[1]).toMatchObject({ root: '/docs/OneMark', relPath: 'Welcome.md' });
  });

  it('says why a folder did not open', async () => {
    tauri({ library_launch: () => launch({}), library_pick: () => { throw new Error('cannot read folder'); } });
    (await shellHost(ask)).menu(() => {}, () => {})[0]!.run();
    await vi.waitFor(() => expect(document.querySelector('.om-toast')?.textContent).toContain('The folder did not open. Cannot read folder.'));
  });

  it('adds copies of the files that the user picks', async () => {
    tauri({ library_launch: () => launch({ root: '/notes' }) });
    const added = vi.fn();
    const item = (await shellHost(ask)).menu(() => {}, added).find(({ label }) => label === 'Add Markdown files…');
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function pick(this: HTMLInputElement) {
      this.dispatchEvent(new Event('change'));
    });
    item!.run();
    click.mockRestore();
    expect(added).toHaveBeenCalledOnce();
  });

  it('lets Rust ask where exported pages go, with and without a folder', async () => {
    for (const root of ['/notes', null]) {
      const calls = tauri({ library_launch: () => launch({ root }), library_export: () => 'Desktop' });
      const files = [{ name: 'a.html', bytes: new TextEncoder().encode('<p>') }];
      expect(await (await shellHost(ask)).library.exportFiles(files)).toBe('Desktop');
      expect(calls).toContainEqual(['library_export', { files: [{ name: 'a.html', data: 'PHA+' }] }]);
    }
  });

  it('on a phone: many exported notes are one file, and one note stays as it is', async () => {
    const calls = tauri({ library_launch: () => launch({ root: '/docs', canPickFolder: false }), library_list_tree: () => [{ name: 'a.md', path: 'a.md', kind: 'file', size: 1, modifiedAt: 1 }], library_export: () => '' });
    const { library } = await shellHost(ask);
    const page = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) });
    await library.exportFiles([page('a.html', '<p>')]);
    expect(calls).toContainEqual(['library_export', { files: [{ name: 'a.html', data: 'PHA+' }] }]);

    await library.exportFiles([page('a.html', 'one'), page('A.html', 'two'), page('a.html', 'three')]);
    const [, { files }] = calls.at(-1) as [string, { files: Array<{ name: string; data: string }> }];
    expect(files.map((file) => file.name)).toEqual(['OneMark notes.zip']);
    const inside = unzipSync(Uint8Array.from(atob(files[0]!.data), (letter) => letter.charCodeAt(0)));
    expect(Object.entries(inside).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)])).toEqual([
      ['a.html', 'one'],
      ['A 2.html', 'two'],
      ['a 3.html', 'three'],
    ]);
  });

  it('shows one file with its own journal', async () => {
    const calls = tauri({ library_launch: () => launch({ root: '/downloads', file: 'read.md' }) });
    const host = await shellHost(ask);
    expect(host.library.singleFile).toBe('read.md');
    expect(calls).toContainEqual(['appdata_read', { name: expect.stringMatching(/^drafts-file-[0-9a-f]+\.json$/) }]);
    expect(calls).not.toContainEqual(['appdata_read', { name: 'drafts.json' }]);
  });

  it('opens a note of the library in a window of its own', async () => {
    const calls = tauri({ library_launch: () => launch({ root: '/notes' }) });
    const { library } = await shellHost(ask);
    await library.openWindow!('docs/Plan.md');
    expect(calls).toContainEqual(['library_open_window', { root: '/notes', relPath: 'docs/Plan.md' }]);
  });

  it('on a phone: writes the welcome note, offers no folders and does not watch', async () => {
    const calls = tauri({
      library_launch: () => launch({ root: '/docs', canPickFolder: false }),
      library_list_tree: () => [],
      library_list_dir: () => [],
      library_exists: () => false,
      library_stat: () => [1, 1],
    });
    const host = await shellHost(ask);
    expect(host.library.name).toBe('My notes');
    expect(host.library.watch).toBeUndefined();
    expect(host.library.openWindow).toBeUndefined();
    expect(host.menu(() => {}, () => {}).map((item) => item.label)).toEqual(['Add Markdown files…']);
    expect(calls.find(([name]) => name === 'library_write')?.[1]).toMatchObject({ relPath: 'Welcome.md' });
  });

  it('starts also when the draft journal is broken', async () => {
    tauri({
      library_launch: () => launch({ root: '/notes' }),
      appdata_read: ({ name }) => (name === 'drafts.json' ? '{ broken' : null),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await shellHost(ask)).library.id).toBe('/notes');
    expect(warn).toHaveBeenCalled();
  });

  it('reads images as data and answers null for a missing one', async () => {
    tauri({
      library_launch: () => launch({ root: '/notes' }),
      library_read_image: ({ relPath }) => {
        if (relPath !== 'a.png') throw new Error('missing');
        return 'data:image/png;base64,AA';
      },
    });
    const { library } = await shellHost(ask);
    expect(await library.image('a.png')).toBe('data:image/png;base64,AA');
    expect(await library.image('b.png')).toBeNull();
  });
});

describe('the browser host without storage', () => {
  it('keeps the app usable and says that notes are lost', async () => {
    const host = await browserHost(ask); // jsdom has no file storage
    expect(host.library.notice).toContain('lost when you close');
    await host.library.tree.createFile('a.md', 'x');
    expect(await host.library.image('a.png')).toBeNull();
    await expect(host.library.saveImage('a.png', new Uint8Array())).rejects.toThrow('browser storage');
  });
});
