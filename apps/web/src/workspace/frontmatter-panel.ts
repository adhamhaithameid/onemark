/**
 * The frontmatter panel (onemark-76u.9): exists only while the active
 * document has a closed frontmatter block; rows re-sync on outside changes,
 * never while the writer edits the panel itself. Doc access stays dynamic —
 * the panel always edits the ACTIVE tab, even after the user switched tabs
 * while it was open.
 */

import { createFrontmatterPanel, parseFrontmatter } from '../frontmatter.js';

export interface FrontmatterControllerParams {
  editorPane: HTMLElement;
  /** The mode matrix grants the panel to Notes; shells opt in. */
  editing: boolean;
  /** The active tab's document text at call time. */
  getDoc: () => string;
  /** Rewrites the active tab's document to `next`. */
  applyDoc: (next: string) => void;
}

export interface FrontmatterController {
  refresh(source: string): void;
  dispose(): void;
}

export function createFrontmatterController(
  params: FrontmatterControllerParams,
): FrontmatterController {
  let panel: { el: HTMLElement; refresh: () => void } | null = null;

  return {
    refresh(source: string): void {
      const has = parseFrontmatter(source) !== null;
      if (has && !panel && params.editing) {
        panel = createFrontmatterPanel(params.getDoc, params.applyDoc);
        params.editorPane.prepend(panel.el);
      } else if (has && panel) {
        panel.refresh();
      } else if (!has && panel) {
        panel.el.remove();
        panel = null;
      }
    },

    dispose(): void {
      panel?.el.remove();
      panel = null;
    },
  };
}

/** Parks the cursor at the end of the frontmatter block after a panel edit. */
export function frontmatterPanelAnchor(next: string): number {
  const end = next.indexOf('\n---', 4);
  return end < 0 ? 0 : end + 1;
}
