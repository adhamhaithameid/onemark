import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EMPTY_CANVAS, addNodes, parseCanvas, type Canvas } from '../src/canvas/canvas-file.js';
import { createCanvasSaver } from '../src/canvas/canvas-saver.js';

const canvas = (id: string): Canvas => addNodes(EMPTY_CANVAS, { id, type: 'text', text: '', x: 0, y: 0, width: 1, height: 1 });

function make(known = 'old') {
  const disk = { text: known as string | undefined };
  const hooks = {
    read: vi.fn(async () => disk.text),
    write: vi.fn(async (text: string) => void (disk.text = text)),
    keepMine: vi.fn(async () => true),
    load: vi.fn(),
    failed: vi.fn(),
  };
  const onDisk = (): string | undefined => parseCanvas(disk.text ?? '').nodes[0]?.id;
  return { disk, hooks, onDisk, saver: createCanvasSaver(known, hooks) };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('saving a canvas', () => {
  it('writes the last of many changes, once', async () => {
    const { hooks, onDisk, saver } = make();
    for (const id of ['a', 'b', 'c']) saver.save(canvas(id));
    expect(hooks.write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(hooks.write).toHaveBeenCalledTimes(1);
    expect(onDisk()).toBe('c');
    expect(await saver.flush()).toBe(true); // nothing waits
    expect(hooks.write).toHaveBeenCalledTimes(1);
  });

  it('asks before it writes over another program, and not after its own write', async () => {
    const { disk, hooks, onDisk, saver } = make();
    saver.save(canvas('a'));
    await saver.flush();
    saver.save(canvas('b'));
    await saver.flush();
    expect(hooks.keepMine).not.toHaveBeenCalled();
    disk.text = 'theirs';
    saver.save(canvas('c'));
    await saver.flush();
    expect(hooks.keepMine).toHaveBeenCalledTimes(1);
    expect(onDisk()).toBe('c');
  });

  it('shows the other version when the user takes it', async () => {
    const { disk, hooks, saver } = make();
    hooks.keepMine.mockResolvedValue(false);
    disk.text = 'theirs';
    saver.save(canvas('a'));
    await saver.flush();
    expect(hooks.load).toHaveBeenCalledWith('theirs');
    expect(disk.text).toBe('theirs');
    await vi.advanceTimersByTimeAsync(5000);
    expect(hooks.write).not.toHaveBeenCalled();
  });

  it('keeps a change that could not be written, and a newer one wins', async () => {
    const { hooks, onDisk, saver } = make();
    hooks.write.mockRejectedValueOnce(new Error('full'));
    saver.save(canvas('a'));
    expect(await saver.flush()).toBe(false);
    expect(hooks.failed).toHaveBeenCalledTimes(1);
    expect(await saver.flush()).toBe(true);
    expect(onDisk()).toBe('a');
    hooks.write.mockImplementationOnce(async () => {
      saver.save(canvas('new'));
      throw new Error('full');
    });
    saver.save(canvas('b'));
    await saver.flush();
    await saver.flush();
    expect(onDisk()).toBe('new');
  });

  it('writes a file again that is gone', async () => {
    const { disk, hooks, onDisk, saver } = make();
    disk.text = undefined;
    saver.save(canvas('a'));
    await saver.flush();
    expect(hooks.keepMine).not.toHaveBeenCalled();
    expect(onDisk()).toBe('a');
  });
});
