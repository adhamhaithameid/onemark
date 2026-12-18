/**
 * Touch UX (onemark-4mr.8): the swipe-drawer gesture classifier and the
 * touch-target contract. The classifier is pure so the gesture math tests
 * without a touch device; `wireSwipeDrawer` binds it to the real events.
 */

export interface Point {
  x: number;
  y: number;
}

/** Screen edge width that still counts as an edge gesture (CSS px). */
export const EDGE_ZONE = 24;
/** Minimum horizontal travel for a deliberate swipe. */
export const SWIPE_MIN = 48;

export type SwipeAction = 'open-drawer' | 'close-drawer' | null;

/**
 * Classifies a touch sequence. `drawerOpen` is the drawer state at touch
 * start; swipes never toggle more than once per gesture.
 *
 * - Rightward swipe starting in the left edge zone opens the drawer.
 * - Leftward swipe starting inside the open drawer closes it.
 * - Anything diagonal, short, or elsewhere is not a drawer gesture.
 */
export function classifySwipe(
  start: Point,
  end: Point,
  drawerOpen: boolean,
  edgeZone = EDGE_ZONE,
  min = SWIPE_MIN,
): SwipeAction {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  // Deliberate horizontal swipes only: within ~27° of the horizontal axis.
  if (Math.abs(dx) < min || Math.abs(dy) > Math.abs(dx) * 0.5) return null;
  if (!drawerOpen && dx > 0 && start.x <= edgeZone) return 'open-drawer';
  if (drawerOpen && dx < 0 && start.x <= edgeZone + 320) return 'close-drawer';
  return null;
}

/**
 * Binds the classifier to an element's touch events. Returns an unbind
 * function. Actions run only when the shell allows them (the callback
 * receives the classified action and decides).
 */
export function wireSwipeDrawer(
  target: HTMLElement,
  isDrawerOpen: () => boolean,
  onAction: (action: Exclude<SwipeAction, null>) => void,
): () => void {
  let start: Point | undefined;
  const onStart = (e: TouchEvent): void => {
    const touch = e.touches[0];
    if (touch) start = { x: touch.clientX, y: touch.clientY };
  };
  const onEnd = (e: TouchEvent): void => {
    const touch = e.changedTouches[0];
    if (!touch || !start) return;
    const action = classifySwipe(start, { x: touch.clientX, y: touch.clientY }, isDrawerOpen());
    start = undefined;
    if (action) onAction(action);
  };
  target.addEventListener('touchstart', onStart, { passive: true });
  target.addEventListener('touchend', onEnd, { passive: true });
  return () => {
    target.removeEventListener('touchstart', onStart);
    target.removeEventListener('touchend', onEnd);
  };
}
