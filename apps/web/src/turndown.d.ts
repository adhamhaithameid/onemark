/**
 * Local declaration for `turndown` (onemark-76u.7). The community types
 * package did not resolve under pnpm's isolated store on this machine; the
 * app uses this small surface only, so it is declared here, next to its
 * single consumer (assets.ts). The runtime contract is pinned by
 * test/assets.test.ts.
 */
declare module 'turndown' {
  interface TurndownOptions {
    headingStyle?: 'setext' | 'atx';
    codeBlockStyle?: 'indented' | 'fenced';
    bulletListMarker?: '-' | '+' | '*';
    emDelimiter?: '_' | '*';
    strongDelimiter?: '**' | '__';
    linkStyle?: 'inlined' | 'referenced';
  }
  export default class TurndownService {
    constructor(options?: TurndownOptions);
    remove(filter: string | string[]): void;
    turndown(html: string): string;
  }
}
