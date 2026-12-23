import { GFM_OPTIONS } from '@onemark/engine';
import { describe, expect, it } from 'vitest';

import { startWorkerEngine } from '../src/worker-engine.js';

function fakeWorker() {
  const sent: Array<Record<string, unknown>> = [];
  const worker = { postMessage: (m: Record<string, unknown>) => void sent.push(m) } as unknown as Worker;
  const engine = startWorkerEngine(() => worker);
  const answer = (data: Record<string, unknown>): void =>
    (worker.onmessage as unknown as (e: { data: unknown }) => void)({ data });
  const crash = (message: string): void => (worker.onerror as unknown as (e: { message: string }) => void)({ message });
  return { engine, sent, answer, crash };
}

describe('the worker client', () => {
  it('gives each answer to its own request, in any order', async () => {
    const w = fakeWorker();
    const ast = w.engine.parse('a', GFM_OPTIONS);
    const blocks = w.engine.renderUnsafeBlocks('b', 'dark');
    const index = w.engine.index('{}');
    const [first, second, third] = w.sent.map((m) => m['id']);
    w.answer({ id: third, answer: '[]' });
    w.answer({ id: second, blocks: ['<p>b</p>'] });
    w.answer({ id: first, ast: { type: 'document' } });
    await expect(Promise.all([ast, blocks, index])).resolves.toEqual([{ type: 'document' }, ['<p>b</p>'], '[]']);
    expect(w.sent[1]).toMatchObject({ source: 'b', render: { theme: 'dark' } });
  });

  it('rejects on an error, on a wrong answer, and on a crash', async () => {
    const w = fakeWorker();
    const failed = w.engine.index('{}');
    w.answer({ id: 1, error: 'bad request' });
    await expect(failed).rejects.toThrow('bad request');
    const wrong = w.engine.renderUnsafeBlocks('x', 'light');
    w.answer({ id: 2, answer: '[]' });
    await expect(wrong).rejects.toThrow('no payload');
    const both = [w.engine.index('{}'), w.engine.parse('x', GFM_OPTIONS)];
    w.crash('out of memory');
    for (const pending of both) await expect(pending).rejects.toThrow('out of memory');
    w.answer({ id: 99 }); // an answer nobody waits for
  });
});
