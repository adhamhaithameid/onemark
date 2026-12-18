/**
 * View switching (onemark-76u.2): Read / Source / Split / Live over the two
 * shared panes. Apply a view: toggle pane visibility and carry the preview
 * scroll across the hidden gap. Panes stay in the DOM (never recreated), so
 * the editor's cursor and undo history survive every switch for free.
 * Hiding an element can reset its scroll in real browsers, so the preview
 * position is saved while visible and restored the moment it comes back.
 */

import { DOCUMENT_VIEWS, type DocumentView } from './types.js';

export interface ViewPanes {
  container: HTMLElement;
  editorPane: HTMLElement;
  previewPane: HTMLElement;
}

/** The saved preview scroll, shared across switches. */
export interface ScrollBox {
  value: number;
}

/** Called with true when the view switches into Live, false out of it. */
export type LiveHook = (active: boolean) => void;

export function applyView(
  next: DocumentView,
  panes: ViewPanes,
  scroll: ScrollBox,
  onLive: LiveHook,
): void {
  if (!DOCUMENT_VIEWS.includes(next)) throw new Error(`unknown view: ${next}`);
  const previewVisible = next === 'read' || next === 'split';
  if (!previewVisible) scroll.value = panes.previewPane.scrollTop;
  panes.editorPane.classList.toggle('onemark-hidden', next === 'read');
  panes.previewPane.classList.toggle('onemark-hidden', next === 'source' || next === 'live');
  panes.container.dataset['view'] = next;
  if (previewVisible) panes.previewPane.scrollTop = scroll.value;
  onLive(next === 'live');
}
