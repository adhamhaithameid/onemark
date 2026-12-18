import { describe, expect, it } from 'vitest';
import { storageContract, treeContract } from './contract.js';
import { FsaStorage, pickFsaDirectory, type DirectoryPicker } from '../src/index.js';
import { makeFakeHandleRoot } from './fake-handle-root.js';

/**
 * The File System Access API provider (Chromium) runs the same two contract
 * suites against the same handle fake as OPFS: real FSA directory handles
 * satisfy the identical structural surface (`values`, `getFileHandle`,
 * `getDirectoryHandle`, `removeEntry`), so a behaviour that differs between
 * the two web providers is a bug in the shared engine, not a test change.
 */
storageContract('fsa (fake root)', async () => new FsaStorage(makeFakeHandleRoot()));
treeContract('fsa (fake root)', async () => new FsaStorage(makeFakeHandleRoot()));

describe('FsaStorage specifics', () => {
  it('is the folder provider on web: canOpenFolder, no trash, no watch', () => {
    const fsa = new FsaStorage(makeFakeHandleRoot());
    expect(fsa.id).toBe('folder');
    expect(fsa.capabilities).toEqual({
      canOpenFolder: true,
      canWrite: true,
      canWatch: false,
      canTrash: false,
    });
  });
});

describe('pickFsaDirectory', () => {
  const makePicker = (outcome: (() => Promise<unknown>) | undefined): DirectoryPicker & { calls: number } => {
    const picker = {
      calls: 0,
      showDirectoryPicker: (() => {
        picker.calls++;
        if (!outcome) throw new DOMException('The user aborted a request.', 'AbortError');
        return outcome();
      }) as DirectoryPicker['showDirectoryPicker'],
    };
    return picker as DirectoryPicker & { calls: number };
  };

  it('wraps the browser picker into an FsaStorage over the picked root', async () => {
    const root = makeFakeHandleRoot();
    const picker = makePicker(() => Promise.resolve(root));
    const fsa = await pickFsaDirectory(picker);
    expect(picker.calls).toBe(1);
    expect(fsa?.capabilities.canOpenFolder).toBe(true);
    await fsa?.createFile('picked.md', 'content');
    expect(await fsa?.stat('picked.md')).toMatchObject({ path: 'picked.md' });
  });

  it('answers undefined when the user cancels (AbortError), instead of throwing', async () => {
    const picker = makePicker(undefined);
    const fsa = await pickFsaDirectory(picker);
    expect(fsa).toBeUndefined();
  });

  it('propagates non-abort picker failures', async () => {
    const picker = makePicker(() => Promise.reject(new Error('denied')));
    await expect(pickFsaDirectory(picker)).rejects.toThrow('denied');
  });
});
