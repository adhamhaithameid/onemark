/**
 * Task 1.5 — bundled syntax highlighting via shiki. Perf ladder rung 3
 * (ADR-0019 item 3, ADR-0024): grammars load lazily, per language, on first
 * use.
 *
 * The renderer proper never imports shiki: it stays synchronous, dependency-
 * light and byte-exact for the conformance suites. This module is the adapter
 * the worker initialises before its first render and hands to
 * `renderToUnsafeBlocks` through `RenderOptions.highlighter`.
 *
 * Lazy, but never network-bound: every grammar and theme is a bundled chunk
 * resolved from the app's own assets, so M2's zero-network guarantee holds.
 * The language set here is the v1 bundle; widening it is a deliberate
 * size-budget decision (M6), not a drive-by.
 */

import { walk, type MarkdownNode } from '@onemark/engine';
import { createHighlighterCore, type HighlighterCore } from 'shiki/core';
import { createOnigurumaEngine } from 'shiki/engine/oniguruma';

import { escapeHtml } from './escape.js';

export interface SyntaxHighlighter {
  /**
   * Token spans for `code` in `lang`, or `null` when the language is not in
   * the bundle or its grammar is not loaded yet. The returned markup is
   * escaped HTML whose spans carry `tk-*` classes — no inline styles, so the
   * sanitiser's allowlist stays closed and styling flows through a
   * stylesheet, the way GitHub's own `pl-*` classes work.
   */
  highlight(code: string, lang: string, theme: 'light' | 'dark'): string | null;

  /**
   * The `.tk-*` class rules this adapter emits spans for, for the given
   * theme. The application ships this next to the vendored theme CSS.
   */
  css(theme: 'light' | 'dark'): string;

  /**
   * Loads the grammars for these language ids (aliases accepted) once each,
   * in parallel, deduplicating concurrent requests. Callers pre-load the
   * languages a document uses so the synchronous `highlight` never degrades
   * a bundled language to plain escaping mid-document.
   */
  ensureLanguages(langs: Iterable<string>): Promise<void>;
}

/** Languages available for lazy load. Sorted, deduplicated aliases included. */
export const BUNDLED_LANGS = [
  'bash',
  'c',
  'css',
  'go',
  'html',
  'javascript',
  'json',
  'markdown',
  'python',
  'rust',
  'typescript',
] as const;

/** shiki language ids plus the aliases GitHub fence info strings actually use. */
const LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  ts: 'typescript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  py: 'python',
  rs: 'rust',
  golang: 'go',
  yml: 'json', // closest bundled grammar; YAML is a deliberate v1 omission
};

/**
 * Every fence language an AST uses, ready for `ensureLanguages`. Fence info
 * strings are kept as written — aliases included — because `ensureLanguages`
 * resolves them through the same alias map. Inline render paths call this
 * before rendering so the synchronous `highlight` never degrades a bundled
 * language to plain escaping; the worker path does the same pre-render.
 */
export function collectFenceLanguages(
  root: MarkdownNode,
  into: Set<string> = new Set(),
): Set<string> {
  walk(root, (node) => {
    const lang = node.attrs?.['lang'];
    if (node.type === 'code_block' && typeof lang === 'string' && lang) into.add(lang);
  });
  return into;
}

/** One bundled chunk per grammar — the granularity rung 3 exists for. */
type LanguageLoader = () => Promise<Parameters<HighlighterCore['loadLanguage']>[0]>;
const LANGUAGE_IMPORTS: Record<string, LanguageLoader> = {
  bash: () => import('@shikijs/langs/bash'),
  c: () => import('@shikijs/langs/c'),
  css: () => import('@shikijs/langs/css'),
  go: () => import('@shikijs/langs/go'),
  html: () => import('@shikijs/langs/html'),
  javascript: () => import('@shikijs/langs/javascript'),
  json: () => import('@shikijs/langs/json'),
  markdown: () => import('@shikijs/langs/markdown'),
  python: () => import('@shikijs/langs/python'),
  rust: () => import('@shikijs/langs/rust'),
  typescript: () => import('@shikijs/langs/typescript'),
};

export async function createSyntaxHighlighter(): Promise<SyntaxHighlighter> {
  // The core starts with zero grammars: worker startup loads two themes and
  // the wasm engine, and a document's grammars arrive on first use. The full
  // `createHighlighter` would compile all eleven grammars before the first
  // message could even be parsed.
  const highlighter: HighlighterCore = await createHighlighterCore({
    langs: [],
    themes: [
      import('@shikijs/themes/github-light'),
      import('@shikijs/themes/github-dark'),
    ],
    engine: createOnigurumaEngine(import('shiki/wasm')),
  });

  const loaded = new Set<string>();
  const pending = new Map<string, Promise<void>>();

  /** theme → colour → stable class name. Classes are content-addressed by colour. */
  const classes = new Map<'light' | 'dark', Map<string, string>>();
  const classFor = (theme: 'light' | 'dark', rawColor: string): string => {
    // Themes write `#d73a49`, tokens carry `#D73A49`. As two keys, a token
    // would get a class that `css()` of another instance does not know.
    const color = rawColor.toLowerCase();
    let byColor = classes.get(theme);
    if (!byColor) {
      byColor = new Map();
      classes.set(theme, byColor);
    }
    let cls = byColor.get(color);
    if (!cls) {
      cls = `tk-${theme}-${byColor.size.toString(36)}`;
      byColor.set(color, cls);
    }
    return cls;
  };

  // Pre-register every colour each theme defines, so `css()` is complete before
  // the first render and never depends on which languages have been highlighted.
  for (const [themeName, key] of [
    ['github-light', 'light'],
    ['github-dark', 'dark'],
  ] as const) {
    const theme = highlighter.getTheme(themeName);
    for (const setting of theme.settings ?? []) {
      if (setting.settings?.foreground) classFor(key, setting.settings.foreground);
    }
  }

  return {
    highlight(code, lang, theme) {
      const id = LANG_ALIASES[lang] ?? lang;
      if (!loaded.has(id)) return null;
      const { tokens } = highlighter.codeToTokens(code, {
        lang: id,
        theme: theme === 'dark' ? 'github-dark' : 'github-light',
      });
      return tokens
        .map((line) =>
          line
            .map((token) => {
              if (!token.content) return '';
              const color = token.color ?? 'inherit';
              return `<span class="${classFor(theme, color)}">${escapeHtml(token.content)}</span>`;
            })
            .join(''),
        )
        .join('\n');
    },

    async ensureLanguages(langs) {
      const wanted = new Set<string>();
      for (const lang of langs) {
        const id = LANG_ALIASES[lang] ?? lang;
        if (LANGUAGE_IMPORTS[id] && !loaded.has(id)) wanted.add(id);
      }
      await Promise.all(
        [...wanted].map(async (id) => {
          const loader = LANGUAGE_IMPORTS[id];
          if (!loader) return;
          let inFlight = pending.get(id);
          if (!inFlight) {
            inFlight = highlighter
              .loadLanguage(await loader())
              .then(() => {
                loaded.add(id);
              })
              .finally(() => {
                pending.delete(id);
              });
            pending.set(id, inFlight);
          }
          return inFlight;
        }),
      );
    },

    css(theme) {
      const byColor = classes.get(theme);
      if (!byColor) return '';
      const rules: string[] = [];
      for (const [color, cls] of byColor) {
        rules.push(`.${cls} { color: ${color}; }`);
      }
      return rules.join('\n');
    },
  };
}
