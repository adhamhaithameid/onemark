import { describe, expect, it } from 'vitest';

import { OpfsStorage } from '../src/index.js';
import { makeFakeHandleRoot } from './fake-handle-root.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);

async function library() {
  const root = makeFakeHandleRoot();
  const storage = new OpfsStorage(root);
  await storage.createFolder('trip/assets');
  const assets = await (await root.getDirectoryHandle('trip')).getDirectoryHandle('assets');
  const file = await (await assets.getFileHandle('a.png', { create: true })).createWritable();
  await file.write(PNG.buffer);
  await file.close();
  return { root, storage };
}

describe('files that are not text', () => {
  it('survive a move of their folder, byte for byte', async () => {
    const { root, storage } = await library();
    await storage.renamePath('trip', 'journey');
    const assets = await (await root.getDirectoryHandle('journey')).getDirectoryHandle('assets');
    const copy = await (await assets.getFileHandle('a.png')).getFile();
    expect(new Uint8Array(await copy.arrayBuffer())).toEqual(PNG);
  });

  it('do not open as a note, so a save can never break them', async () => {
    const { storage } = await library();
    const ref = { ...(await storage.stat('trip/assets/a.png')), id: 'trip/assets/a.png' };
    await expect(storage.read(ref)).rejects.toThrow('not a text file');
  });

  it('text keeps its byte order mark', async () => {
    const { storage } = await library();
    await storage.createFile('win.md', '\ufeff# Hi\r\n');
    expect(await storage.read({ ...(await storage.stat('win.md')), id: 'win.md' })).toBe('\ufeff# Hi\r\n');
  });
});
