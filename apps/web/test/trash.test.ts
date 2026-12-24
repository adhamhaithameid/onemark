import { MemoryStorage, type TreeStorageProvider } from '@onemark/storage';
import { describe, expect, it } from 'vitest';

import { createTrash } from '../src/trash.js';

const NOW = 1_700_000_000_000;
const text = (tree: TreeStorageProvider, path: string): Promise<string> =>
  tree.read({ id: path, name: path, path, size: 0, modifiedAt: 0 });

describe('the trash of the library', () => {
  async function start(files: Record<string, string>): Promise<{ tree: TreeStorageProvider; trash: ReturnType<typeof createTrash>; paths: () => Promise<string[]> }> {
    const tree: TreeStorageProvider = new MemoryStorage();
    for (const [path, content] of Object.entries(files)) {
      if (path.includes('/')) await tree.createFolder(path.slice(0, path.lastIndexOf('/')));
      await tree.createFile(path, content);
    }
    const paths = async () => (await tree.listTree()).filter((e) => e.kind === 'file').map((e) => e.path);
    return { tree, trash: createTrash(tree, () => NOW), paths };
  }

  it('keeps the place and the time of each deletion, also two at once', async () => {
    const { trash, paths } = await start({ 'a.md': '1', 'docs/deep/b.md': '2' });
    await trash.put('a.md');
    await trash.put('docs/deep/b.md');
    expect(await paths()).toEqual([]);
    expect(await trash.list()).toEqual([
      { id: `.trash/${NOW + 1}`, name: 'b.md', folder: 'docs/deep', deletedAt: NOW + 1 },
      { id: `.trash/${NOW}`, name: 'a.md', folder: '', deletedAt: NOW },
    ]);
  });

  it('puts a note back, beside a newer one with its name', async () => {
    const { tree, trash, paths } = await start({ 'docs/a.md': 'old' });
    const id = await trash.put('docs/a.md');
    await tree.createFile('docs/a.md', 'new');
    expect(await trash.restore(id)).toEqual(['docs/a 2.md']);
    expect(await paths()).toEqual(['docs/a 2.md', 'docs/a.md']);
    expect([await text(tree, 'docs/a.md'), await text(tree, 'docs/a 2.md')]).toEqual(['new', 'old']);
    expect(await trash.list()).toEqual([]);
  });

  it('puts a folder back, also into one that is there again', async () => {
    const { tree, trash, paths } = await start({ 'docs/a.md': '1', 'docs/in/b.md': '2' });
    const id = await trash.put('docs');
    expect((await trash.list())[0]).toMatchObject({ name: 'docs', folder: '', files: 2 });
    await tree.createFolder('docs/in');
    await tree.createFile('docs/in/c.md', '3');
    expect((await trash.restore(id)).sort()).toEqual(['docs/a.md', 'docs/in/b.md']);
    expect(await paths()).toEqual(['docs/in/b.md', 'docs/in/c.md', 'docs/a.md']);
  });

  it('shows what Obsidian and older versions left there, and restores it to the library', async () => {
    const { trash, paths } = await start({ [`.trash/${NOW}-Old.md`]: '1', '.trash/Obsidian.md': '2', '.trash/Folder/x.md': '3' });
    const items = await trash.list();
    expect(items.map(({ name, files }) => [name, files]).sort()).toEqual([['Folder', 1], ['Obsidian.md', undefined], ['Old.md', undefined]]);
    for (const { id } of items) await trash.restore(id);
    expect((await paths()).sort()).toEqual(['Folder/x.md', 'Obsidian.md', 'Old.md']);
  });

  it('erases for good, and changes nothing when a deletion fails', async () => {
    const { trash, paths } = await start({ 'a.md': '1' });
    await expect(trash.put('gone.md')).rejects.toThrow();
    expect(await paths()).toEqual(['a.md']);
    await trash.erase(await trash.put('a.md'));
    expect(await trash.list()).toEqual([]);
    await expect(trash.restore('.trash/1.md')).rejects.toThrow('not in the trash');
  });
});
