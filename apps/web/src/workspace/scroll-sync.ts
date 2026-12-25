/**
 * Side by side, the page follows the text: the same line stands at the same
 * height. The binding hangs off the tab's own scroller, so each tab syncs
 * alone. `follow` runs at most once for each frame.
 */
export function bindScrollSync(from: HTMLElement, follow: () => void): () => void {
  let frame = 0;
  const handler = (): void => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(follow);
  };
  from.addEventListener('scroll', handler, { passive: true });
  return () => {
    cancelAnimationFrame(frame);
    from.removeEventListener('scroll', handler);
  };
}
