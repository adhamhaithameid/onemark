/**
 * Proportional scroll sync (task 1.16). The AST carries exact positions for
 * a future precise mapping; v1 keeps panes aligned by scroll fraction. The
 * binding hangs off the tab's own scroller so each tab syncs independently.
 */

export function bindScrollSync(from: HTMLElement, to: HTMLElement): () => void {
  const handler = (): void => {
    const fromMax = from.scrollHeight - from.clientHeight;
    const toMax = to.scrollHeight - to.clientHeight;
    if (fromMax <= 0 || toMax <= 0) return;
    to.scrollTop = (from.scrollTop / fromMax) * toMax;
  };
  from.addEventListener('scroll', handler, { passive: true });
  return () => from.removeEventListener('scroll', handler);
}
