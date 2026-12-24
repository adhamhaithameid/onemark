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

export type SwipeAction = 'open-drawer' | 'close-drawer' | 'open-info' | null;

/**
 * Classifies a touch sequence. `drawerOpen` is the drawer state at touch
 * start; swipes never toggle more than once per gesture.
 *
 * - Rightward swipe starting in the left edge zone opens the drawer.
 * - Leftward swipe starting inside the open drawer closes it.
 * - Leftward swipe starting at the right edge opens the panel of the note.
 * - Anything diagonal, short, or elsewhere is not a drawer gesture.
 */
export function classifySwipe(
  start: Point,
  end: Point,
  drawerOpen: boolean,
  edgeZone = EDGE_ZONE,
  min = SWIPE_MIN,
  width = Infinity,
): SwipeAction {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  // Deliberate horizontal swipes only: within ~27° of the horizontal axis.
  if (Math.abs(dx) < min || Math.abs(dy) > Math.abs(dx) * 0.5) return null;
  if (!drawerOpen && dx > 0 && start.x <= edgeZone) return 'open-drawer';
  if (drawerOpen && dx < 0 && start.x <= edgeZone + 320) return 'close-drawer';
  if (!drawerOpen && dx < 0 && start.x >= width - edgeZone) return 'open-info';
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
    // A second finger makes it another gesture.
    start = touch && e.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : undefined;
  };
  const onEnd = (e: TouchEvent): void => {
    const touch = e.changedTouches[0];
    if (!touch || !start) return;
    const action = classifySwipe(start, { x: touch.clientX, y: touch.clientY }, isDrawerOpen(), EDGE_ZONE, SWIPE_MIN, innerWidth);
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

export type TwoFingerSwipe = 'left' | 'right' | 'up' | 'down' | null;

/**
 * Two fingers that move the same way (Bear on iPhone and iPad). A pinch also
 * has two fingers, but their distance changes.
 */
export function classifyTwoFingers(start: [Point, Point], end: [Point, Point], min = SWIPE_MIN): TwoFingerSwipe {
  const gap = ([a, b]: [Point, Point]): number => Math.hypot(a.x - b.x, a.y - b.y);
  if (Math.abs(gap(end) - gap(start)) > min) return null;
  const dx = (end[0].x + end[1].x - start[0].x - start[1].x) / 2;
  const dy = (end[0].y + end[1].y - start[0].y - start[1].y) / 2;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < min) return null;
  if (Math.abs(dx) > 2 * Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  if (Math.abs(dy) > 2 * Math.abs(dx)) return dy > 0 ? 'down' : 'up';
  return null;
}

export function wireTwoFingerSwipe(target: HTMLElement, onSwipe: (swipe: Exclude<TwoFingerSwipe, null>) => void): () => void {
  const pointsOf = (e: TouchEvent): [Point, Point] => {
    const [a, b] = [e.touches[0]!, e.touches[1]!];
    return [
      { x: a.clientX, y: a.clientY },
      { x: b.clientX, y: b.clientY },
    ];
  };
  let start: [Point, Point] | undefined;
  let last: [Point, Point] | undefined;
  const onStart = (e: TouchEvent): void => {
    start = last = e.touches.length === 2 ? pointsOf(e) : undefined;
  };
  const onMove = (e: TouchEvent): void => {
    if (start && e.touches.length === 2) last = pointsOf(e);
  };
  const onEnd = (e: TouchEvent): void => {
    // The first finger that lifts ends the gesture; a cancelled one is none.
    const swipe = e.type === 'touchend' && start && last ? classifyTwoFingers(start, last) : null;
    start = last = undefined;
    if (swipe) onSwipe(swipe);
  };
  const events = [
    ['touchstart', onStart],
    ['touchmove', onMove],
    ['touchend', onEnd],
    ['touchcancel', onEnd],
  ] as const;
  for (const [type, listener] of events) target.addEventListener(type, listener, { passive: true });
  return () => {
    for (const [type, listener] of events) target.removeEventListener(type, listener);
  };
}

/** Travel of a finger that pulls the search down. */
const PULL = 96;

/**
 * One finger pulls the note down when it is at its top already. `onPull`
 * gets the way, from 0 to 1; `onRelease` runs when the finger lifts after
 * the whole way.
 */
export function wirePullDown(
  target: HTMLElement,
  isAtTop: () => boolean,
  onPull: (part: number) => void,
  onRelease: () => void,
): () => void {
  let start: Point | undefined;
  let part = 0;
  const onStart = (e: TouchEvent): void => {
    const touch = e.touches[0];
    start = touch && e.touches.length === 1 && isAtTop() ? { x: touch.clientX, y: touch.clientY } : undefined;
  };
  const set = (next: number): void => {
    if (next === part) return;
    part = next;
    onPull(part);
  };
  const onMove = (e: TouchEvent): void => {
    const touch = e.touches[0];
    if (!start || !touch) return;
    const down = touch.clientY - start.y;
    // Up, sideways, or a scroll that has begun: another gesture.
    if (e.touches.length > 1 || down < 0 || Math.abs(touch.clientX - start.x) > Math.max(24, down) || !isAtTop()) {
      start = undefined;
      set(0);
    } else set(Math.min(1, down / PULL));
  };
  const onEnd = (e: TouchEvent): void => {
    const isDone = start !== undefined && part === 1 && e.type === 'touchend';
    start = undefined;
    set(0);
    if (isDone) onRelease();
  };
  const events = [['touchstart', onStart], ['touchmove', onMove], ['touchend', onEnd], ['touchcancel', onEnd]] as const;
  for (const [type, listener] of events) target.addEventListener(type, listener, { passive: true });
  return () => {
    for (const [type, listener] of events) target.removeEventListener(type, listener);
  };
}

/** Travel of one finger that moves the columns, and the longest time for it (ms). */
const COLUMN_MIN = 80;
const COLUMN_TIME = 600;

/**
 * One quick finger over the note or a list, on a screen with columns. What
 * moves sideways itself keeps its swipe: a row, a wide table, the editor's
 * selection. The edges of the screen have their own gestures.
 */
export function wireColumnSwipe(target: HTMLElement, isActive: () => boolean, onSwipe: (direction: 'left' | 'right') => void): () => void {
  let start: (Point & { at: number }) | undefined;
  const onStart = (e: TouchEvent): void => {
    const touch = e.touches[0];
    start = undefined;
    if (!touch || e.touches.length !== 1 || !isActive()) return;
    if (touch.clientX <= EDGE_ZONE || touch.clientX >= innerWidth - EDGE_ZONE) return;
    if ((e.target as Element).closest('.om-row, input, .om-size-handle') || scrollsSideways(e.target, target)) return;
    start = { x: touch.clientX, y: touch.clientY, at: e.timeStamp };
  };
  const onEnd = (e: TouchEvent): void => {
    const touch = e.changedTouches[0];
    const from = start;
    start = undefined;
    if (!from || !touch || e.type === 'touchcancel' || e.timeStamp - from.at > COLUMN_TIME) return;
    const dx = touch.clientX - from.x;
    if (Math.abs(dx) < COLUMN_MIN || Math.abs(touch.clientY - from.y) > Math.abs(dx) / 2) return;
    if (getSelection()?.isCollapsed === false) return; // the finger marked text
    onSwipe(dx > 0 ? 'right' : 'left');
  };
  const events = [['touchstart', onStart], ['touchend', onEnd], ['touchcancel', onEnd]] as const;
  for (const [type, listener] of events) target.addEventListener(type, listener, { passive: true });
  return () => {
    for (const [type, listener] of events) target.removeEventListener(type, listener);
  };
}

/** Sideways movement of a trackpad that counts as a swipe. */
const TRACKPAD_MIN = 120;
/** A pause this long (ms) ends a gesture; its momentum has no pause. */
const TRACKPAD_PAUSE = 160;

/** True when something between the event and the root scrolls sideways. */
function scrollsSideways(from: EventTarget | null, root: HTMLElement): boolean {
  for (let node = from as Element | null; node && node !== root; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(node).overflowX)) return true;
  }
  return false;
}

/**
 * A sideways swipe on a trackpad, once per gesture. `left` is a swipe of the
 * fingers to the left. A wide table or code block keeps its own scroll.
 */
export function wireTrackpadSwipe(target: HTMLElement, onSwipe: (direction: 'left' | 'right') => void): () => void {
  let sum = 0;
  let last = -Infinity;
  let isDone = false;
  const onWheel = (e: WheelEvent): void => {
    if (e.timeStamp - last > TRACKPAD_PAUSE) {
      sum = 0;
      isDone = false;
    }
    last = e.timeStamp;
    if (isDone || e.ctrlKey || Math.abs(e.deltaX) <= 2 * Math.abs(e.deltaY) || scrollsSideways(e.target, target)) return;
    sum += e.deltaX;
    if (Math.abs(sum) < TRACKPAD_MIN) return;
    isDone = true;
    onSwipe(sum > 0 ? 'left' : 'right');
  };
  target.addEventListener('wheel', onWheel, { passive: true });
  return () => target.removeEventListener('wheel', onWheel);
}

/** Width of the two actions behind a row. */
export const ROW_ACTIONS_WIDTH = 144;

/**
 * A finger moves a row sideways to uncover the actions behind it. The mouse
 * does not: it drags the note to a folder.
 */
export function wireRowSwipe(
  line: HTMLElement,
  row: HTMLElement,
  /** Built at the first swipe: most rows never need them. */
  actions: () => HTMLElement,
  onOpen: () => void,
): { close(): void } {
  let built: HTMLElement | undefined;
  let start: Point | undefined;
  let from = 0;
  let isSideways = false;
  const move = (x: number): void => {
    row.style.transform = x === 0 ? '' : `translateX(${x}px)`;
  };
  const settle = (isOpen: boolean): void => {
    from = isOpen ? -ROW_ACTIONS_WIDTH : 0;
    move(from);
    if (isOpen) {
      line.dataset['swipe'] = 'open';
      onOpen();
    } else delete line.dataset['swipe'];
  };
  const reach = (e: PointerEvent): number =>
    Math.max(-ROW_ACTIONS_WIDTH * 1.2, Math.min(0, from + e.clientX - (start as Point).x));
  row.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    start = { x: e.clientX, y: e.clientY };
    isSideways = false;
  });
  row.addEventListener('pointermove', (e) => {
    if (!start) return;
    const [dx, dy] = [Math.abs(e.clientX - start.x), Math.abs(e.clientY - start.y)];
    if (!isSideways) {
      if (dx < 10 || dx < dy) return;
      isSideways = true;
      if (!built) line.prepend((built = actions()));
      row.setPointerCapture?.(e.pointerId);
      line.dataset['swipe'] = 'drag';
    }
    move(reach(e));
  });
  // Else Chromium on Android takes the swipe for a scroll that still rolls, and
  // its first tap only stops that: a quick tap on Pin did nothing (onemark-7r7).
  row.addEventListener(
    'touchmove',
    (e) => {
      if (isSideways && e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
  row.addEventListener('pointerup', (e) => {
    if (start && isSideways) settle(reach(e) < -ROW_ACTIONS_WIDTH / 2);
    start = undefined;
  });
  row.addEventListener('pointercancel', () => {
    if (start && isSideways) settle(from !== 0);
    start = undefined;
  });
  // The tap after a swipe, or on an open row, must not open the note.
  row.addEventListener(
    'click',
    (e) => {
      if (!isSideways && from === 0) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!isSideways) settle(false);
      isSideways = false;
    },
    true,
  );
  return { close: () => settle(false) };
}
