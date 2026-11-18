// @vitest-environment jsdom
/**
 * onemark-5bw.6 (TM-002): preview link click policy. The pure rule table
 * (`decideLinkAction`) is pinned case by case; the delegated wiring
 * (`attachPreviewLinkPolicy`) is driven through real DOM events, including
 * the bypass attempts a hostile document would try (target=_blank, middle
 * click, unsafe schemes).
 */

import { confirm as dialogConfirm } from '@tauri-apps/plugin-dialog';
import { openUrl as openerOpenUrl } from '@tauri-apps/plugin-opener';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { attachPreviewLinkPolicy, decideLinkAction } from '../src/link-policy.js';

// The shell defaults dynamic-import these plugin modules, so the mocks stand
// in for them in every test of this file; suites that inject their own hooks
// never reach them.
vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: vi.fn() }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }));

const APP_ORIGIN = 'https://app.example';

describe('decideLinkAction: the rules table', () => {
  it('ignores empty and whitespace-only hrefs', () => {
    for (const href of ['', '   ', '\n\t']) {
      expect(decideLinkAction(href, { origin: APP_ORIGIN })).toEqual({ action: 'ignore' });
    }
  });

  it('lets same-document fragments scroll without a confirm', () => {
    for (const href of ['#section', '#fn-a', '#user-content-hello']) {
      expect(decideLinkAction(href, { origin: APP_ORIGIN })).toEqual({ action: 'in-page' });
    }
  });

  it('swallows app-origin links: relative paths and the dev server origin', () => {
    for (const href of ['./other.md', '../b.md', '/docs/x', '//app.example/x', 'https://app.example/page']) {
      expect(decideLinkAction(href, { origin: APP_ORIGIN })).toEqual({ action: 'ignore' });
    }
  });

  it('sends external http/https to confirm-open with the host and resolved URL', () => {
    expect(decideLinkAction('https://example.com/a?b=c', { origin: APP_ORIGIN })).toEqual({
      action: 'confirm-open',
      url: 'https://example.com/a?b=c',
      host: 'example.com',
    });
    expect(decideLinkAction('//other.example/x', { origin: APP_ORIGIN })).toEqual({
      action: 'confirm-open',
      url: 'https://other.example/x',
      host: 'other.example',
    });
  });

  it('sends mailto to confirm-open with the address as the shown host', () => {
    expect(decideLinkAction('mailto:someone@example.com', { origin: APP_ORIGIN })).toEqual({
      action: 'confirm-open',
      url: 'mailto:someone@example.com',
      host: 'someone@example.com',
    });
    // The scheme is case-insensitive for the URL parser.
    expect(decideLinkAction('MAILTO:someone@example.com', { origin: APP_ORIGIN }).action).toBe(
      'confirm-open',
    );
  });

  it('refuses every other scheme, however it is spelled', () => {
    for (const href of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'java\tscript:alert(1)', // WHATWG parsing strips the tab; the scheme is still javascript:
      'vbscript:x',
      'file:///etc/passwd',
      'ftp://example.com/a',
      'data:text/html,<b>x</b>',
      'blob:https://x/y',
    ]) {
      expect(decideLinkAction(href, { origin: APP_ORIGIN })).toEqual({ action: 'ignore' });
    }
  });

  it('ignores what it cannot parse', () => {
    expect(decideLinkAction('http://[', { origin: APP_ORIGIN })).toEqual({ action: 'ignore' });
  });
});

describe('attachPreviewLinkPolicy: the delegated wiring', () => {
  let preview: HTMLElement;
  let hooks: { confirm: ReturnType<typeof vi.fn>; openExternal: ReturnType<typeof vi.fn> };
  let unbind: () => void;

  beforeEach(() => {
    document.body.replaceChildren();
    preview = document.createElement('div');
    document.body.append(preview);
    hooks = { confirm: vi.fn(() => true), openExternal: vi.fn() };
    unbind = attachPreviewLinkPolicy(preview, hooks);
  });

  afterAll(() => {
    unbind?.();
  });

  function putAnchor(html: string): HTMLAnchorElement {
    preview.innerHTML = html;
    return preview.querySelector('a') as HTMLAnchorElement;
  }

  // A confirm may resolve over microtasks (the shell's native dialog returns
  // a promise); a macrotask tick lets every branch land before assertions.
  async function fire(
    anchor: Element,
    type: 'click' | 'auxclick' = 'click',
    button = 0,
  ): Promise<MouseEvent> {
    const event = new MouseEvent(type, { button, bubbles: true, cancelable: true });
    anchor.dispatchEvent(event);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return event;
  }

  it('confirms with the host, then opens externally on confirmation', async () => {
    const anchor = putAnchor('<a href="https://evil.example/p">trap</a>');
    const event = await fire(anchor);
    expect(event.defaultPrevented).toBe(true); // the webview never navigates
    expect(hooks.confirm).toHaveBeenCalledTimes(1);
    const message = hooks.confirm.mock.calls[0]?.[0] as string;
    expect(message).toContain('evil.example'); // the reader sees where it goes
    expect(hooks.openExternal).toHaveBeenCalledWith('https://evil.example/p');
  });

  it('opens nothing when the confirm is refused', async () => {
    hooks.confirm.mockReturnValueOnce(false);
    const anchor = putAnchor('<a href="https://evil.example/p">trap</a>');
    const event = await fire(anchor);
    expect(event.defaultPrevented).toBe(true);
    expect(hooks.openExternal).not.toHaveBeenCalled();
  });

  it('is not bypassable by target=_blank', async () => {
    const anchor = putAnchor('<a href="https://evil.example/p" target="_blank">trap</a>');
    const event = await fire(anchor);
    expect(event.defaultPrevented).toBe(true);
    expect(hooks.confirm).toHaveBeenCalledTimes(1);
    expect(hooks.openExternal).toHaveBeenCalledWith('https://evil.example/p');
  });

  it('is not bypassable by middle click (auxclick)', async () => {
    const anchor = putAnchor('<a href="https://evil.example/p">trap</a>');
    const event = await fire(anchor, 'auxclick', 1);
    expect(event.defaultPrevented).toBe(true);
    expect(hooks.confirm).toHaveBeenCalledTimes(1);
    expect(hooks.openExternal).toHaveBeenCalledWith('https://evil.example/p');
  });

  it('ignores right clicks (button 2): no confirm, no open, no preventDefault', async () => {
    const anchor = putAnchor('<a href="https://evil.example/p">trap</a>');
    const event = await fire(anchor, 'auxclick', 2);
    expect(event.defaultPrevented).toBe(false); // the context menu stays clean
    expect(hooks.confirm).not.toHaveBeenCalled();
    expect(hooks.openExternal).not.toHaveBeenCalled();
  });

  it('is not bypassable by modifier clicks (Cmd/Ctrl)', async () => {
    const anchor = putAnchor('<a href="https://evil.example/p">trap</a>');
    const event = new MouseEvent('click', {
      button: 0,
      bubbles: true,
      cancelable: true,
      metaKey: true,
      ctrlKey: true,
    });
    anchor.dispatchEvent(event);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(event.defaultPrevented).toBe(true);
    expect(hooks.openExternal).toHaveBeenCalledWith('https://evil.example/p');
  });

  it('lets fragment links scroll (no preventDefault, no confirm)', async () => {
    const anchor = putAnchor('<a href="#section">jump</a>');
    const event = await fire(anchor);
    expect(event.defaultPrevented).toBe(false);
    expect(hooks.confirm).not.toHaveBeenCalled();
    expect(hooks.openExternal).not.toHaveBeenCalled();
  });

  it('swallows app-origin links without a confirm', async () => {
    const anchor = putAnchor('<a href="./sibling.md">next</a>');
    const event = await fire(anchor);
    expect(event.defaultPrevented).toBe(true);
    expect(hooks.confirm).not.toHaveBeenCalled();
    expect(hooks.openExternal).not.toHaveBeenCalled();
  });

  it('swallows unsafe schemes as the last line of defence', async () => {
    // The renderer and sanitiser refuse these at build time; the click policy
    // is the gate behind them if anything ever slips through.
    for (const href of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://x.example/a']) {
      const anchor = putAnchor(`<a href="${href}">x</a>`);
      const event = await fire(anchor);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(hooks.confirm).not.toHaveBeenCalled();
    expect(hooks.openExternal).not.toHaveBeenCalled();
  });

  it('ignores clicks that are not on an anchor', async () => {
    preview.innerHTML = '<p>plain text</p>';
    const event = await fire(preview.querySelector('p') as Element);
    expect(event.defaultPrevented).toBe(false);
    expect(hooks.confirm).not.toHaveBeenCalled();
  });

  it('covers anchors produced by later renders (delegation, not per-node binding)', async () => {
    // First render had no anchor; the policy must still catch the new one.
    const anchor = putAnchor('<a href="https://added-later.example">late</a>');
    const event = await fire(anchor);
    expect(event.defaultPrevented).toBe(true);
    expect(hooks.openExternal).toHaveBeenCalledWith('https://added-later.example/');
  });

  it('stops listening after unsubscribe', async () => {
    unbind();
    const anchor = putAnchor('<a href="https://evil.example/p">trap</a>');
    const event = await fire(anchor);
    // Unsubscribed: nothing intercepts. (src-tauri still refuses navigation.)
    expect(event.defaultPrevented).toBe(false);
    expect(hooks.openExternal).not.toHaveBeenCalled();
  });
});

describe('attachPreviewLinkPolicy: the default confirm and opener', () => {
  // The finding behind this suite: wry ships no JavaScript confirm panel for
  // WKWebView, so window.confirm returns false silently inside the shell. The
  // default confirm must therefore route through the dialog plugin when the
  // policy runs inside Tauri, and through window.confirm in a plain browser.
  let preview: HTMLElement;
  let unbind: (() => void) | undefined;

  const setTauri = (on: boolean): void => {
    if (on) {
      Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
    } else {
      delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  };

  const fire = async (href: string): Promise<MouseEvent> => {
    preview.innerHTML = `<a href="${href}">trap</a>`;
    const anchor = preview.querySelector('a') as HTMLAnchorElement;
    const event = new MouseEvent('click', { button: 0, bubbles: true, cancelable: true });
    anchor.dispatchEvent(event);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return event;
  };

  beforeEach(() => {
    document.body.replaceChildren();
    preview = document.createElement('div');
    document.body.append(preview);
    setTauri(false);
    unbind = attachPreviewLinkPolicy(preview);
  });

  afterEach(() => {
    unbind?.();
    setTauri(false);
    vi.mocked(dialogConfirm).mockReset();
    vi.mocked(openerOpenUrl).mockReset();
  });

  it('the browser default confirms through window.confirm and opens with noopener', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    const event = await fire('https://evil.example/p');

    expect(event.defaultPrevented).toBe(true);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(String(confirmSpy.mock.calls[0]?.[0])).toContain('evil.example');
    expect(openSpy).toHaveBeenCalledWith('https://evil.example/p', '_blank', 'noopener,noreferrer');
    expect(dialogConfirm).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
    openSpy.mockRestore();
  });

  it('the browser default refuses without opening on a false confirm', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    const event = await fire('https://evil.example/p');

    expect(event.defaultPrevented).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
    openSpy.mockRestore();
  });

  it('the shell default confirms through the dialog plugin and opens through the opener', async () => {
    setTauri(true);
    vi.mocked(dialogConfirm).mockResolvedValue(true);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    const event = await fire('https://evil.example/p');

    expect(event.defaultPrevented).toBe(true);
    expect(dialogConfirm).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(dialogConfirm).mock.calls[0]?.[0])).toContain('evil.example');
    expect(openerOpenUrl).toHaveBeenCalledWith('https://evil.example/p');
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('the shell default refuses without opening when the dialog says no', async () => {
    setTauri(true);
    vi.mocked(dialogConfirm).mockResolvedValue(false);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    const event = await fire('https://evil.example/p');

    expect(event.defaultPrevented).toBe(true); // fail-closed unchanged
    expect(openerOpenUrl).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('a dialog-plugin failure refuses the link (fail closed)', async () => {
    setTauri(true);
    vi.mocked(dialogConfirm).mockRejectedValue(new Error('plugin unavailable'));
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    const event = await fire('https://evil.example/p');

    expect(event.defaultPrevented).toBe(true);
    expect(openerOpenUrl).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });
});
