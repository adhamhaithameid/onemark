/**
 * The desktop KV store (onemark-76u.5.3): app metadata (mode, settings, the
 * tab session) lives in app data through the appdata commands, never in
 * localStorage — ADR-0031, and a hard requirement discovered with the kill
 * -9 harness: WebKit's localStorage can deadlock for a long time in the
 * instance after a SIGKILL, which froze crash recovery at the first
 * settings read.
 *
 * The KV interface is synchronous, so the dict preloads once at boot;
 * writes update the memory dict and flush fire-and-forget.
 */

import { shellInvoke } from './shell-invoke.js';
import type { KV } from './shell/settings.js';

const KV_FILE = 'kv.json';

export async function appDataKV(): Promise<KV> {
  const invoke = shellInvoke();
  let dict: Record<string, string> = {};
  try {
    const raw = await invoke<string | null>('appdata_read', { name: KV_FILE });
    if (raw) dict = JSON.parse(raw) as Record<string, string>;
  } catch {
    // corrupt or missing: start empty, never block boot
  }
  // One write at a time: the commands run on several threads, so two free
  // writes could land in the wrong order and bring an old value back.
  let last: Promise<unknown> = Promise.resolve();
  const flush = (): void => {
    const contents = JSON.stringify(dict);
    last = last.then(() => invoke('appdata_write', { name: KV_FILE, contents })).catch(() => {
      // a failed write loses one setting, never the app
    });
  };
  return {
    getItem: (key) => dict[key] ?? null,
    setItem: (key, value) => {
      dict[key] = value;
      flush();
    },
    removeItem: (key) => {
      delete dict[key];
      flush();
    },
  };
}
