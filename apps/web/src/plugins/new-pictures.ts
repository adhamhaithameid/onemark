/**
 * The way out that a plugin still has (threat model TM-012). It has no
 * network, but a note can show a picture from the web, and the address of the
 * picture can hold the text of a note. So a change by a plugin that adds such
 * an address asks the user first.
 */
const ADDRESSES = ['src', 'srcset', 'poster', 'background', 'data', 'href', 'xlink:href'];
/** A link goes nowhere without a click, and the click asks. */
const isLink = (node: Element, name: string): boolean => name === 'href' && /^(?:a|area)$/i.test(node.tagName);
/** The web and the app read a few odd addresses in different ways. */
const PLACES = ['https://onemark.invalid/', 'tauri://onemark.invalid/'];

/** The site of an address, or undefined when it stays in the library. */
function siteOf(address: string): string | undefined {
  for (const place of PLACES) {
    try {
      const url = new URL(address, place);
      if (/^(?:data|blob):$/.test(url.protocol)) return undefined;
      if (url.hostname !== 'onemark.invalid') return url.hostname || url.protocol;
    } catch {
      return address.slice(0, 60); // unclear, so the user decides
    }
  }
  return undefined;
}

/** Each address in the page that loads without a click, with its site. */
function remotePictures(html: string): Map<string, string> {
  // This document is not on a screen: it loads nothing.
  const page = new DOMParser().parseFromString(html, 'text/html');
  const found = new Map<string, string>();
  const add = (address: string): void => {
    const site = siteOf(address);
    if (site !== undefined) found.set(address, site);
  };
  for (const node of page.querySelectorAll('*')) {
    for (const name of ADDRESSES) {
      const value = node.getAttribute(name);
      if (value === null || isLink(node, name)) continue;
      if (name === 'srcset') value.split(/[\s,]+/).filter((part) => part !== '' && !/^[\d.]+[wx]$/.test(part)).forEach(add);
      else add(value.trim());
    }
  }
  // Mermaid can load pictures too, and it reads its own text.
  for (const code of page.querySelectorAll('code')) {
    if (!/\bmermaid\b/i.test(`${code.className} ${code.parentElement?.className} ${code.parentElement?.getAttribute('lang')}`)) continue;
    for (const line of (code.textContent ?? '').split('\n')) {
      if (/img|image|url|src|\/\/|\\\\|&|#\d/i.test(line)) found.set(line, 'a diagram');
    }
  }
  return found;
}

/** The sites of the pictures that `after` shows and `before` does not. */
export async function newPictures(before: string, after: string, draw: (markdown: string) => Promise<string[]>): Promise<string[]> {
  const pictures = async (text: string): Promise<Map<string, string>> => remotePictures((await draw(text)).join('\n'));
  const next = await pictures(after);
  if (next.size === 0) return [];
  const known = await pictures(before);
  return [...new Set([...next].filter(([address]) => !known.has(address)).map(([, site]) => site))];
}
