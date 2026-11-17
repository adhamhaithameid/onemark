/**
 * Preview link click policy (onemark-5bw.6, threat TM-002).
 *
 * A hostile document can point a link anywhere. In the Tauri shell a plain
 * click used to navigate the main webview away from the app; the document won
 * and the app was gone. The policy here closes that: every click on an anchor
 * inside the preview is intercepted, only http/https/mailto may leave at all,
 * and leaving requires a host-visible confirm followed by the OS opener. The
 * webview itself never navigates (src-tauri refuses top-level navigations as
 * the second gate) and never spawns a new webview (window.open requests are
 * denied in src-tauri).
 *
 * `decideLinkAction` is the pure rule set; `attachPreviewLinkPolicy` is the
 * delegated DOM wiring around it. Framework-free like the rest of apps/web.
 */

/** Where a link click may go, decided by `decideLinkAction`. */
export type LinkDecision =
  /** Swallow the click: no confirm, no navigation, nothing. */
  | { action: 'ignore' }
  /** Same-document fragment: let the browser scroll, nothing leaves the page. */
  | { action: 'in-page' }
  /** Ask with the host shown, then hand to the OS opener on confirmation. */
  | { action: 'confirm-open'; url: string; host: string };

export interface LinkContext {
  /** Origin the preview document runs in. Links to it stay inside the app. */
  origin: string;
}

/** The only schemes that may ever leave the app (issue text, verbatim rule). */
const LEAVING_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/**
 * The link rules. One function, so the tests can pin the table exactly:
 *
 * | href                                  | decision      |
 * | ------------------------------------- | ------------- |
 * | empty / whitespace                    | ignore        |
 * | `#fragment` (same document)           | in-page       |
 * | resolves to the app origin            | ignore        |
 * | `http:` / `https:` (other origin)     | confirm-open  |
 * | `mailto:`                             | confirm-open  |
 * | any other scheme (`file:`, `ftp:`, `javascript:`, ...) | ignore |
 * | unparseable                           | ignore        |
 *
 * Resolution uses the WHATWG URL parser — the same one the browser uses to
 * pick the scheme — so control characters it strips (`java\tscript:`) cannot
 * make a scheme look safer than what a click would really do. App-origin
 * links (relative `.md` paths, dev-server URLs) are swallowed, not confirmed:
 * navigating to them would replace the app, which is exactly what must never
 * happen.
 */
export function decideLinkAction(href: string, ctx: LinkContext): LinkDecision {
  const raw = href.trim();
  if (raw === '') return { action: 'ignore' };
  // A fragment scrolls this document; it cannot navigate the webview away.
  if (raw.startsWith('#')) return { action: 'in-page' };

  let resolved: URL;
  try {
    resolved = new URL(raw, ctx.origin);
  } catch {
    return { action: 'ignore' };
  }

  if (resolved.origin === ctx.origin) return { action: 'ignore' };
  if (!LEAVING_PROTOCOLS.has(resolved.protocol)) return { action: 'ignore' };

  // `mailto:` has no host component — the address is what the reader must see.
  const host = resolved.protocol === 'mailto:' ? resolved.pathname : resolved.host;
  return { action: 'confirm-open', url: resolved.href, host };
}

export interface LinkPolicyHooks {
  /** Host-visible confirm. Default: window.confirm. Returning false refuses. */
  confirm?(message: string): boolean;
  /** Hands the URL to the OS browser. Default: Tauri opener, else window.open. */
  openExternal?(url: string): void;
}

/** True only inside the Tauri shell — the same detection main.ts uses. */
function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Opens outside the app. In the shell this goes through tauri-plugin-opener
 * (dynamically imported so the web build never pulls the binding); in a plain
 * browser dev session, window.open with noopener. If the opener IPC fails in
 * the shell, the fallback would raise a new-window request — which src-tauri
 * denies — so a plugin failure cannot open anything in-webview either.
 */
function defaultOpenExternal(url: string): void {
  if (inTauri()) {
    void import('@tauri-apps/plugin-opener')
      .then((m) => m.openUrl(url))
      .catch(() => {
        window.open(url, '_blank', 'noopener,noreferrer');
      });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Installs the policy on a preview container as a delegated listener, so it
 * covers every render (the workspace replaces the pane's innerHTML per
 * render) and every anchor the renderer or raw HTML produced. Handles
 * `click` (primary button, keyboard activation) and `auxclick` (middle
 * click), both preventDefault-ed before any navigation or window request can
 * start. Modifier clicks (Cmd/Ctrl) go through the same confirm — a link
 * leaving the app always does.
 *
 * Returns the unsubscribe function; the workspace calls it from destroy().
 */
export function attachPreviewLinkPolicy(
  preview: HTMLElement,
  hooks: LinkPolicyHooks = {},
): () => void {
  const confirm = hooks.confirm ?? ((message: string) => window.confirm(message));
  const openExternal = hooks.openExternal ?? defaultOpenExternal;

  const handler = (event: MouseEvent): void => {
    // `click` is primary-button and keyboard only; non-primary arrives via
    // `auxclick`, where the middle click would otherwise try to spawn a window.
    if (event.type === 'click' && event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest('a[href]');
    if (!anchor) return;

    const href = anchor.getAttribute('href') ?? '';
    const decision = decideLinkAction(href, { origin: window.location.origin });

    // Fragment scrolls are the only click this policy lets the browser run.
    if (decision.action === 'in-page') return;

    // Everything else is swallowed first: the webview must never navigate,
    // whatever the decision turns out to be.
    event.preventDefault();
    if (decision.action === 'ignore') return;

    const confirmed = confirm(`Open ${decision.host} in your browser?\n\n${decision.url}`);
    if (confirmed) openExternal(decision.url);
  };

  preview.addEventListener('click', handler);
  preview.addEventListener('auxclick', handler);
  return () => {
    preview.removeEventListener('click', handler);
    preview.removeEventListener('auxclick', handler);
  };
}
