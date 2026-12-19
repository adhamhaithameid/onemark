/**
 * The tab strip DOM (onemark-4mr.3): one button per open tab, a "+" button,
 * drag reorder, and the dirty/close affordances. Pure rendering — the entry
 * point owns the tab state and the operations the callbacks invoke. The
 * shell decides strip visibility from the mode config (onemark-4mr.9):
 * Viewer hides it, Notes shows it.
 */

import type { Tab, TabSummary } from './types.js';

export const TABSTRIP_CLASS = 'om-tabstrip';
const TAB_CLASS = 'om-tab';
const TAB_ACTIVE_CLASS = 'om-tab--active';
const TAB_DIRTY_CLASS = 'om-tab-dirty';
const TAB_CLOSE_CLASS = 'om-tab-close';

/** Display state of one tab on the strip. */
export function summaryOf(tab: Tab, activeId: string | undefined): TabSummary {
  return {
    id: tab.id,
    title: tab.ref?.name ?? tab.title ?? 'Untitled',
    dirty: tab.dirty,
    saveState: tab.saveState,
    active: tab.id === activeId,
    ...(tab.ref ? { refId: tab.ref.id } : {}),
  };
}

export interface TabstripCallbacks {
  onNew(): void;
  onActivate(id: string): void;
  /** Called for the × control; the entry point applies the dirty-confirm rule. */
  onClose(id: string): void;
  onMove(from: number, to: number): void;
}

export interface Tabstrip {
  el: HTMLElement;
  /** Re-renders the strip from the current tabs. */
  notify(tabs: readonly Tab[], activeId: string | undefined): void;
}

export function createTabstrip(callbacks: TabstripCallbacks): Tabstrip {
  const el = document.createElement('nav');
  el.className = TABSTRIP_CLASS;
  el.setAttribute('aria-label', 'Open documents');

  function notify(tabs: readonly Tab[], activeId: string | undefined): void {
    const newTabButton = document.createElement('button');
    newTabButton.type = 'button';
    newTabButton.className = 'om-tab-new';
    newTabButton.textContent = '+';
    newTabButton.setAttribute('aria-label', 'New tab');
    newTabButton.addEventListener('click', () => callbacks.onNew());
    el.replaceChildren(
      ...tabs.map((tab) => {
        const active = tab.id === activeId;
        const summary = summaryOf(tab, activeId);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = active ? `${TAB_CLASS} ${TAB_ACTIVE_CLASS}` : TAB_CLASS;
        button.draggable = true;
        button.dataset['tabId'] = tab.id;
        const title = document.createElement('span');
        title.className = 'om-tab-title';
        title.textContent = summary.title;
        const dirtyMark = document.createElement('span');
        dirtyMark.className = TAB_DIRTY_CLASS;
        dirtyMark.setAttribute('aria-label', 'Unsaved changes');
        const close = document.createElement('span');
        close.className = TAB_CLOSE_CLASS;
        close.setAttribute('aria-label', 'Close tab');
        close.textContent = '×';
        button.append(title, ...(tab.dirty ? [dirtyMark] : []), close);

        button.addEventListener('click', (e) => {
          if (e.target === close) callbacks.onClose(tab.id);
          else callbacks.onActivate(tab.id);
        });
        button.addEventListener('dragstart', (e) => {
          e.dataTransfer?.setData('text/onemark-tab', String(tabs.indexOf(tab)));
        });
        button.addEventListener('dragover', (e) => e.preventDefault());
        button.addEventListener('drop', (e) => {
          e.preventDefault();
          const raw = e.dataTransfer?.getData('text/onemark-tab');
          const from = raw === undefined ? NaN : Number(raw);
          if (!Number.isNaN(from)) callbacks.onMove(from, tabs.indexOf(tab));
        });
        return button;
      }),
      newTabButton,
    );
  }

  return { el, notify };
}
