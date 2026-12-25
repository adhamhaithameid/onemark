/**
 * Live view wiring (ADR-0027). The module — and the Lezer extensions for
 * alerts/math/footnotes/emoji (onemark-76u.11) — are dynamically imported on
 * the first switch into 'live' so the Viewer entry (default Read/Split)
 * never pays for them — the M6 bundle gate counts only eager chunks. The
 * per-tab compartments swap the extensions in and out without touching
 * editor state, so tabs created before the first Live switch pick the
 * extensions up on their own first Live activation.
 */

import { markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { Language, LanguageSupport, foldNodeProp } from '@codemirror/language';
import { Prec } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import type { MarkdownExtension, MarkdownParser } from '@lezer/markdown';

import type { DrawBlock } from '../live-view/blocks.js';
import type { RevealScope } from '../live-view/liveView.js';
import type { Tab } from './types.js';

type LiveModule = typeof import('../live-view/liveView.js');
type ExtensionsModule = typeof import('../live-view/extensions.js');

/**
 * GitHub's Markdown for the editor. `markdown()` of CodeMirror also parses the
 * HTML inside a note, and for that it walks the whole note after each key: 70%
 * of the time of a key in a note of 100 KB. The Markdown parser alone still
 * marks HTML as HTML. The keys that continue and delete list markers stay.
 */
/**
 * What folds inside the text: an item with a list below it, and a code block.
 * By default each paragraph of two lines folds too. `writing-aids.ts` adds
 * the headings.
 */
const folds: MarkdownExtension = {
  props: [
    foldNodeProp.add({
      'Paragraph Blockquote Table HTMLBlock BulletList OrderedList': () => null,
      ListItem: (item, state) =>
        item.getChild('BulletList') || item.getChild('OrderedList')
          ? { from: state.doc.lineAt(item.from).to, to: item.to }
          : null,
    }),
  ],
};

function gfm(extension: MarkdownExtension = []): LanguageSupport {
  const parser = (markdownLanguage.parser as MarkdownParser).configure([extension, folds]);
  return new LanguageSupport(
    new Language(markdownLanguage.data, parser, [], 'markdown'),
    Prec.high(keymap.of([...markdownKeymap])),
  );
}

export interface LiveWiring {
  /** True while the active view is Live (or a switch into it is pending). */
  isWanted(): boolean;
  /** Switch Live on/off for the currently active tab. `onReady` runs when the first load took a while. */
  setActive(active: boolean, activeTab: () => Tab | undefined, onReady?: () => void): void;
  /** Dispatch Live into `tab` when it becomes active mid-Live. */
  applyToTab(tab: Tab): void;
  /** Change the reveal scope; touches only a tab that shows Live right now. */
  setScope(scope: RevealScope, activeTab: () => Tab | undefined): void;
  /** The parser config a NEW tab should boot with (extensions if loaded). */
  markdownFactory(): LanguageSupport;
}

export function createLiveWiring(initialScope: RevealScope, drawBlock?: DrawBlock): LiveWiring {
  let scope: RevealScope = initialScope;
  let wanted = false;
  let liveModule: LiveModule | undefined;
  let extensionsModule: ExtensionsModule | undefined;

  function applyToTab(tab: Tab | undefined): void {
    if (!tab || !liveModule) return;
    const effects = [
      tab.liveComp.reconfigure([...liveModule.liveView(scope, drawBlock), liveModule.liveViewTheme]),
    ];
    if (!tab.extApplied && extensionsModule) {
      tab.extApplied = true;
      effects.push(
        tab.langComp.reconfigure(gfm(extensionsModule.liveMarkdownExtension)),
      );
    }
    tab.liveApplied = true;
    tab.view.dispatch({ effects });
  }

  return {
    isWanted: () => wanted,

    setActive(active, activeTab, onReady) {
      wanted = active;
      if (active) {
        if (!liveModule) {
          void Promise.all([
            import('../live-view/liveView.js'),
            import('../live-view/extensions.js'),
          ]).then(([lv, ext]) => {
            liveModule = lv;
            extensionsModule = ext;
            if (!wanted) return;
            applyToTab(activeTab());
            onReady?.();
            // Tabs created before the load get the parser extensions on
            // their next Live activation; no eager dispatch per tab here.
          });
        } else {
          // Already loaded (a scope change or a re-entry): swap immediately.
          applyToTab(activeTab());
        }
      } else {
        const tab = activeTab();
        if (liveModule && tab?.liveApplied) {
          tab.liveApplied = false;
          tab.view.dispatch({ effects: [tab.liveComp.reconfigure([])] });
        }
      }
    },

    applyToTab,

    setScope(next, activeTab) {
      scope = next;
      // Only touch the editor when Live is actually active; a pending import
      // reads `scope` when it resolves, so it picks this value up too.
      const tab = activeTab();
      if (wanted && liveModule && tab?.liveApplied) {
        tab.view.dispatch({
          effects: [
            tab.liveComp.reconfigure([...liveModule.liveView(scope, drawBlock), liveModule.liveViewTheme]),
          ],
        });
      }
    },

    markdownFactory() {
      return gfm(extensionsModule?.liveMarkdownExtension);
    },
  };
}
