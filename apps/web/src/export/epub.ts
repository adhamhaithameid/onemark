/** A note as a book: EPUB 3, one chapter, its headings as the contents. */
import { strToU8, zipSync, type Zippable } from 'fflate';

import { isRightToLeft, prepare, readPicture, type ExportNote } from './prepare.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
/** The reader program chooses font, size and colours; this only gives shape. */
const STYLE = `body { line-height: 1.5; }
img, svg { max-width: 100%; height: auto; }
pre { white-space: pre-wrap; font-size: 0.85em; padding: 0.75em; border: 1px solid #8888; border-radius: 4px; }
code, kbd { font-family: monospace; }
blockquote, .markdown-alert { margin: 1em 0; padding-inline-start: 1em; border-inline-start: 3px solid #8888; }
table { border-collapse: collapse; }
th, td { padding: 0.3em 0.6em; border: 1px solid #8888; }
.contains-task-list { list-style: none; padding-inline-start: 1em; }
`;

/** XML allows almost no control character, also not as an entity. */
const clean = (text: string): string => text.replace(/[^\P{Cc}\t\n\r]|[\uFFFE\uFFFF]/gu, '');
const escape = (text: string): string =>
  clean(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

function page(title: string, language: string, body: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="${XHTML}" xmlns:epub="http://www.idpf.org/2007/ops" lang="${language}" xml:lang="${language}">
<head><title>${escape(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
${body}
</html>
`;
}

/** HTML of the old web that an EPUB may not hold. */
function modernise(root: HTMLElement): void {
  for (const node of root.querySelectorAll<HTMLElement>('[align]')) {
    const side = node.getAttribute('align') ?? '';
    node.removeAttribute('align');
    if (/^(?:left|right|center)$/.test(side)) node.style.textAlign = side;
  }
  for (const node of root.querySelectorAll('*')) {
    for (const { name } of [...node.attributes]) if (name.startsWith('data-') || name === 'tabindex') node.removeAttribute(name);
  }
  const seen = new Set<string>();
  for (const node of root.querySelectorAll('[id]')) {
    if (seen.has(node.id) || /\s/.test(node.id) || node.id === '') node.removeAttribute('id');
    seen.add(node.id);
  }
}

/** `id` and `now` differ for each book. */
export async function buildEpub(
  { title, block }: ExportNote,
  { id, now, language }: { id: string; now: Date; language: string },
): Promise<Uint8Array> {
  const body = prepare(block);
  modernise(body);
  const images: Zippable = {};
  const items: string[] = [];
  for (const [i, img] of [...body.querySelectorAll('img')].entries()) {
    const picture = await readPicture(img.src).catch(() => undefined);
    if (!picture) {
      img.replaceWith(img.alt);
      continue;
    }
    const name = `image-${i + 1}.${picture.type}`;
    images[`OEBPS/${name}`] = [picture.bytes, { level: 0 }];
    items.push(`<item id="image-${i + 1}" href="${name}" media-type="image/${picture.type === 'jpg' ? 'jpeg' : picture.type}"/>`);
    img.setAttribute('src', name);
    for (const side of ['width', 'height'] as const) if (!/^\d+$/.test(img.getAttribute(side) ?? '')) img.removeAttribute(side);
  }
  const headings = [...body.querySelectorAll('h1, h2, h3')].map((heading, i) => {
    heading.id ||= `part-${i + 1}`;
    return `<li><a href="note.xhtml#${escape(encodeURIComponent(heading.id))}">${escape(heading.textContent?.trim() || 'Untitled')}</a></li>`;
  });
  const chapter = document.createElement('body');
  chapter.append(...body.childNodes);
  if (isRightToLeft(chapter.textContent ?? '')) chapter.dir = 'rtl';
  const holds = [chapter.querySelector('math') && 'mathml', chapter.querySelector('svg') && 'svg'].filter(Boolean).join(' ');
  const files = {
    'META-INF/container.xml':
      '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>' +
      '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/content.opf': `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="${language}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">urn:uuid:${id}</dc:identifier>
<dc:title>${escape(title)}</dc:title>
<dc:language>${language}</dc:language>
<meta property="dcterms:modified">${now.toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="note" href="note.xhtml" media-type="application/xhtml+xml"${holds && ` properties="${holds}"`}/>
<item id="style" href="style.css" media-type="text/css"/>
${items.join('\n')}
</manifest>
<spine><itemref idref="note"/></spine>
</package>
`,
    'OEBPS/nav.xhtml': page(
      title,
      language,
      `<body><nav epub:type="toc"><h1>${escape(title)}</h1><ol>${headings.join('') || `<li><a href="note.xhtml">${escape(title)}</a></li>`}</ol></nav></body>`,
    ),
    'OEBPS/note.xhtml': page(title, language, clean(new XMLSerializer().serializeToString(chapter))),
    'OEBPS/style.css': STYLE,
  };
  return zipSync({
    // The first file, not compressed: this is how a program knows an EPUB.
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    ...Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])),
    ...images,
  });
}
