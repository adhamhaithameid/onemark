/** What every browser test needs: files in, files out, and user actions. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';

/**
 * WebKit gives a private window no file storage, and Playwright's normal
 * context is one. A context with a profile on disk is what a Safari user has.
 */
export const test = base.extend<{ context: BrowserContext }>({
  context: async ({ context, browserName, playwright, contextOptions, baseURL }, use) => {
    if (browserName !== 'webkit') {
      await use(context);
      return;
    }
    const profile = mkdtempSync(join(tmpdir(), 'onemark-webkit-'));
    const own = await playwright.webkit.launchPersistentContext(profile, {
      ...contextOptions,
      ...(baseURL ? { baseURL } : {}),
    });
    await use(own);
    await own.close();
    rmSync(profile, { recursive: true, force: true });
  },
});

/** Reads a file of the library straight from browser storage. */
export const stored = (page: Page, path: string): Promise<string | null> =>
  page.evaluate(async (target) => {
    try {
      const parts = target.split('/');
      let folder = await navigator.storage.getDirectory();
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
      const file = await (await folder.getFileHandle(parts.at(-1)!)).getFile();
      // `text()` drops the byte order mark, which the tests check.
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer());
    } catch {
      return null;
    }
  }, path);

/** Puts files into browser storage and reloads. */
export async function seed(page: Page, files: Record<string, string>): Promise<void> {
  await page.evaluate(async (entries) => {
    for (const [path, text] of Object.entries(entries)) {
      const parts = path.split('/');
      let folder = await navigator.storage.getDirectory();
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
      const file = await (await folder.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await file.write(text);
      await file.close();
    }
  }, files);
  await page.reload();
  await expect(page.locator('.om-row').first()).toBeVisible();
}
export const open = (page: Page, title: string) => page.locator('.om-row', { hasText: title }).click();
export const paste = (page: Page, text: string) =>
  page.evaluate((value) => {
    // Firefox ignores `clipboardData` in the event's options.
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { getData: () => value } });
    document.body.dispatchEvent(event);
  }, text);
/** `OM_E2E_LINUX=1` on a Mac tests the keys of Linux and Windows. */
const asLinux = process.env['OM_E2E_LINUX'] === '1';
export const isMac = process.platform === 'darwin' && !asLinux;
export const mod = isMac ? 'Meta' : 'Control';

/** Opens the app with an empty library and waits for the welcome note. */
export async function start(page: Page): Promise<void> {
  if (asLinux) {
    await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'Linux x86_64' }));
  }
  // WebKit shares file storage between profiles: remove what a test left. A
  // page of the same origin without the app, so nothing writes meanwhile.
  await page.goto('/icon-192.png');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    for (const name of names) await root.removeEntry(name, { recursive: true });
  });
  await page.goto('/');
  await expect(page.locator('.om-row').first()).toBeVisible();
}

export async function edit(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.cm-content').click();
}
