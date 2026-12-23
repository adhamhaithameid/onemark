import { afterEach, describe, expect, it, vi } from 'vitest';

// @vitest-environment jsdom
import { appDataKV } from '../src/app-data-kv.js';

const fakeShell = (store: Map<string, string>) => {
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: async (command: string, args?: Record<string, unknown>) => {
      if (command === 'appdata_read') return store.get(String(args?.name)) ?? null;
      if (command === 'appdata_write') {
        store.set(String(args?.name), String(args?.contents));
        return null;
      }
      throw new Error(`unexpected: ${command}`);
    },
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('the app-data KV (onemark-76u.5.3)', () => {
  it('preloads the dict and flushes writes through app data', async () => {
    const store = new Map<string, string>([['kv.json', '{"mode":"notes"}']]);
    fakeShell(store);
    const kv = await appDataKV();
    expect(kv.getItem('mode')).toBe('notes');
    kv.setItem('theme', 'dark');
    kv.removeItem('mode');
    await new Promise((r) => setTimeout(r, 0));
    const written = JSON.parse(store.get('kv.json') as string) as Record<string, string>;
    expect(written).toEqual({ theme: 'dark' });
    expect(kv.getItem('mode')).toBeNull();
    expect(kv.getItem('theme')).toBe('dark');
  });

  it('starts empty on a corrupt document and never blocks boot', async () => {
    const store = new Map<string, string>([['kv.json', '{ not json']]);
    fakeShell(store);
    const kv = await appDataKV();
    expect(kv.getItem('anything')).toBeNull();
    kv.setItem('a', 'b');
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.parse(store.get('kv.json') as string)).toEqual({ a: 'b' });
  });
});
