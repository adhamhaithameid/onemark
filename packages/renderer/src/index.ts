export { renderToUnsafeHtml, renderToUnsafeBlocks, joinBlocks } from './html.js';
export type { RenderOptions } from './html.js';
export {
  renderToSafeHtml,
  sanitiseHtml,
  sanitiseBlocks,
  groupStraddlingBlocks,
  hydrateMathInHtml,
} from './safe.js';
export type { SafeRenderOptions } from './safe.js';
export { createSanitizer, defaultWindow } from './sanitize.js';
export type { DomWindow, Sanitizer } from './sanitize.js';
export { isSafeUrl, isRemoteUrl } from './url-policy.js';
export type { UrlContext } from './url-policy.js';
export { escapeHref, escapeHtml } from './escape.js';
export { filterDisallowedTags } from './tagfilter.js';
export { createSyntaxHighlighter, collectFenceLanguages, BUNDLED_LANGS } from './highlight.js';
export type { SyntaxHighlighter } from './highlight.js';
export { configureMermaid, hydrateMermaid } from './mermaid.js';
