/** The kinds of file that a note can become. The big ones load on demand. */
import { buildStandaloneHtml } from '../frontmatter.js';
import type { ExportNote } from './prepare.js';

export type { ExportNote } from './prepare.js';

export const EXPORT_FORMATS = [
  { value: 'html', label: 'Web page (HTML)' },
  { value: 'docx', label: 'Word (DOCX)' },
  { value: 'epub', label: 'Book (EPUB)' },
  { value: 'jpg', label: 'Picture (JPG)' },
] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number]['value'];

/** `css` is the sheet of the page, for the kinds that look like it. */
export async function buildExport(format: ExportFormat, note: ExportNote, css: string): Promise<Uint8Array> {
  switch (format) {
    case 'html': return new TextEncoder().encode(buildStandaloneHtml(note.block.innerHTML, css, note.title));
    case 'docx': return (await import('./docx.js')).buildDocx(note);
    case 'epub': {
      const language = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(navigator.language) ? navigator.language : 'en';
      return (await import('./epub.js')).buildEpub(note, { id: crypto.randomUUID(), now: new Date(), language });
    }
    case 'jpg': return (await import('./jpg.js')).buildJpg(note, css);
  }
}
