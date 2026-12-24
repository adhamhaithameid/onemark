/** A note as a Word document, with real headings, lists and tables. */
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  InternalHyperlink,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ILevelsOptions,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from 'docx';

import { isRightToLeft, prepare, readPicture, svgAddress, type ExportNote, type Picture } from './prepare.js';

type Block = Paragraph | Table;
type Marks = Pick<IRunOptions, 'bold' | 'italics' | 'strike' | 'superScript' | 'subScript' | 'font' | 'shading' | 'style' | 'color'>;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Where a paragraph is: in which list, how deep, in a quote. */
interface Place {
  /** Levels of lists around it, from 0. -1 is no list. */
  depth: number;
  quotes: number;
}

const MONO = 'Courier New';
const GREY = { type: ShadingType.CLEAR, fill: 'F2F3F5' } as const;
const STEP = 360; // a quarter of an inch, in twentieths of a point
const WIDEST = 600;
const TALLEST = 800;
const HEADINGS = [
  HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
];
const BLOCKS = 'address,article,aside,blockquote,center,dd,details,div,dl,dt,figcaption,figure,footer,h1,h2,h3,h4,h5,h6,header,hr,main,nav,ol,p,pre,section,summary,table,ul';
/** What shows something without a text. */
const SIGNS = 'img, svg, input';
const MARKS: Record<string, Marks> = {
  strong: { bold: true }, b: { bold: true }, th: { bold: true }, summary: { bold: true },
  em: { italics: true }, i: { italics: true },
  del: { strike: true }, s: { strike: true }, strike: { strike: true },
  sup: { superScript: true }, sub: { subScript: true },
  code: { font: MONO, shading: GREY }, kbd: { font: MONO, shading: GREY }, samp: { font: MONO }, tt: { font: MONO },
};

/** Word allows no control characters, and 40 letters in a bookmark. */
const clean = (text: string): string => text.replace(/[^\P{Cc}\t\n\r]|[\uFFFE\uFFFF]/gu, '');

class Writer {
  readonly numberings: Array<{ reference: string; levels: ILevelsOptions[] }> = [];
  private readonly bookmarks = new Map<string, string>();

  constructor(private readonly pictures: ReadonlyMap<Element, Picture>) {}

  private bookmark(id: string): string {
    const known = this.bookmarks.get(id) ?? `part_${this.bookmarks.size + 1}`;
    this.bookmarks.set(id, known);
    return known;
  }

  // ── Inside a paragraph ────────────────────────────────────────────────
  inline(nodes: Iterable<Node>, marks: Marks = {}): ParagraphChild[] {
    return [...nodes].flatMap((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = clean(node.textContent ?? '').replace(/\s+/g, ' ');
        return text === '' ? [] : [new TextRun({ ...marks, text, rightToLeft: isRightToLeft(text) })];
      }
      return node instanceof Element ? this.element(node, marks) : [];
    });
  }

  private element(node: Element, marks: Marks): ParagraphChild[] {
    const tag = node.localName;
    const picture = this.pictures.get(node);
    if (picture) return [this.image(node, picture)];
    switch (tag) {
      case 'br': return [new TextRun({ break: 1 })];
      case 'input': return [new TextRun({ text: node.hasAttribute('checked') ? '☑' : '☐' })];
      case 'img': return this.words(node.getAttribute('alt') ?? '', marks);
      case 'svg': case 'style': case 'script': case 'template': return [];
      // Word has its own language for formulas: the TeX text is the honest form.
      case 'math': return this.words(node.querySelector('annotation')?.textContent ?? node.textContent ?? '', { ...marks, font: MONO });
      case 'a': return this.link(node, marks);
      default: {
        const runs = this.inline(node.childNodes, { ...marks, ...MARKS[tag] });
        return node.id === '' ? runs : [new Bookmark({ id: this.bookmark(node.id), children: runs })];
      }
    }
  }

  private words(text: string, marks: Marks): ParagraphChild[] {
    return text.trim() === '' ? [] : [new TextRun({ ...marks, text: clean(text) })];
  }

  private link(node: Element, marks: Marks): ParagraphChild[] {
    const children = this.inline(node.childNodes, { ...marks, style: 'Hyperlink' });
    const href = node.getAttribute('href') ?? '';
    if (children.length === 0 || href === '') return children;
    return href.startsWith('#')
      ? [new InternalHyperlink({ anchor: this.bookmark(href.slice(1)), children })]
      : [new ExternalHyperlink({ link: href, children })];
  }

  private image(node: Element, { type, bytes, width, height }: Picture): ParagraphChild {
    const wanted = Number(node.localName === 'img' ? node.getAttribute('width') : 0) || width;
    const tall = Number(node.localName === 'img' ? node.getAttribute('height') : 0) || (wanted * height) / width;
    const scale = Math.min(1, WIDEST / wanted, TALLEST / tall);
    const name = node.getAttribute('alt') || node.getAttribute('aria-label') || 'Picture';
    return new ImageRun({
      type,
      data: bytes,
      transformation: { width: Math.max(1, Math.round(wanted * scale)), height: Math.max(1, Math.round(tall * scale)) },
      altText: { name, description: name, title: name },
    });
  }

  // ── Paragraphs ────────────────────────────────────────────────────────
  private paragraph(children: ParagraphChild[], text: string, place: Place, more: IParagraphOptions = {}): Paragraph {
    const indent = place.quotes * STEP + (place.depth + 1) * 2 * STEP;
    return new Paragraph({
      children,
      bidirectional: isRightToLeft(text),
      spacing: { after: place.depth >= 0 ? 60 : 160 },
      // The list itself knows the place of its items.
      ...(indent > 0 && !more.numbering ? { indent: { left: indent } } : {}),
      ...(place.quotes > 0 ? { border: { left: { style: BorderStyle.SINGLE, size: 18, space: 8, color: 'AFB8C1' } } } : {}),
      ...more,
    });
  }

  /** Blocks as they are; the text between them becomes paragraphs. */
  blocks(nodes: Iterable<Node>, place: Place, first: IParagraphOptions = {}): Block[] {
    const out: Block[] = [];
    let loose: Node[] = [];
    let options = first;
    const flush = (): void => {
      const text = loose.map((node) => node.textContent ?? '').join('');
      const children = this.inline(loose);
      const isEmpty = text.trim() === '' && !loose.some((node) => node instanceof Element && (node.matches(SIGNS) || node.querySelector(SIGNS)));
      loose = [];
      if (isEmpty || children.length === 0) return;
      out.push(this.paragraph(children, text, place, options));
      options = {};
    };
    for (const node of nodes) {
      const isBlock = node instanceof Element && !this.pictures.has(node) && (node.matches(BLOCKS) || node.querySelector(BLOCKS) !== null);
      if (!isBlock) {
        loose.push(node);
        continue;
      }
      flush();
      out.push(...this.block(node, place, options));
      options = {};
    }
    flush();
    return out;
  }

  private block(node: Element, place: Place, options: IParagraphOptions): Block[] {
    const text = node.textContent ?? '';
    const level = /^h([1-6])$/.exec(node.localName)?.[1];
    if (level !== undefined) {
      const runs = this.inline(node.childNodes);
      const children = node.id === '' ? runs : [new Bookmark({ id: this.bookmark(node.id), children: runs })];
      return [this.paragraph(children, text, place, { heading: HEADINGS[Number(level) - 1]!, spacing: { before: 240, after: 120 } })];
    }
    switch (node.localName) {
      case 'ul': case 'ol': return this.list(node, place);
      case 'pre': return [this.code(node, place)];
      case 'table': return this.table(node, place);
      case 'hr':
        return [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: 'D0D7DE' } } })];
      case 'blockquote': return this.blocks(node.childNodes, { ...place, quotes: place.quotes + 1 });
      case 'summary': return [this.paragraph(this.inline(node.childNodes, MARKS['summary']), text, place, options)];
      default: {
        const isAlert = node.classList.contains('markdown-alert');
        return this.blocks(node.childNodes, isAlert ? { ...place, quotes: place.quotes + 1 } : place, options);
      }
    }
  }

  private list(node: Element, place: Place): Block[] {
    const depth = Math.min(8, place.depth + 1); // Word has nine levels
    const reference = `list-${this.numberings.length + 1}`;
    const isOrdered = node.localName === 'ol';
    this.numberings.push({
      reference,
      // Word wants every level down to the one in use.
      levels: Array.from({ length: depth + 1 }, (_, level) => ({
        level,
        format: isOrdered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
        text: isOrdered ? `%${level + 1}.` : (['•', '◦', '▪'][level % 3] as string),
        start: Number(node.getAttribute('start') ?? 1) || 1,
        alignment: AlignmentType.START,
        style: { paragraph: { indent: { left: place.quotes * STEP + (level + 1) * 2 * STEP, hanging: STEP } } },
      })),
    });
    return [...node.children].flatMap((item) => {
      const isTask = item.querySelector(':scope > input, :scope > p:first-child > input') !== null;
      // The box stands where a bullet would.
      const left = place.quotes * STEP + (depth + 1) * 2 * STEP;
      const mark: IParagraphOptions = isTask ? { indent: { left, hanging: STEP } } : { numbering: { reference, level: depth } };
      const inside = this.blocks(item.childNodes, { ...place, depth }, mark);
      return inside.length > 0 ? inside : [this.paragraph([], '', { ...place, depth }, mark)];
    });
  }

  private code(node: Element, place: Place): Paragraph {
    const lines = clean(node.textContent ?? '').replace(/\n$/, '').split('\n');
    const children = lines.map((text, i) => new TextRun({ text, font: MONO, size: 19, ...(i > 0 ? { break: 1 } : {}) }));
    return this.paragraph(children, '', place, { shading: GREY });
  }

  private table(node: Element, place: Place): Block[] {
    const rows = [...node.querySelectorAll('tr')].filter((row) => row.closest('table') === node);
    const columns = Math.max(0, ...rows.map((row) => row.children.length));
    if (columns === 0) return [];
    const made = rows.map((row, i) => {
      const cells = [...row.children].map((cell) => {
        const side = cell.getAttribute('align') ?? (cell as HTMLElement).style.textAlign;
        const alignment = side === 'center' ? AlignmentType.CENTER : side === 'right' ? AlignmentType.RIGHT : AlignmentType.START;
        const options: Mutable<IParagraphOptions> = { alignment, spacing: { after: 0 } };
        const isPlain = cell.querySelector(BLOCKS) === null;
        const children: Block[] = isPlain
          ? [this.paragraph(this.inline(cell.childNodes, MARKS[cell.localName]), cell.textContent ?? '', { depth: -1, quotes: 0 }, options)]
          : this.blocks(cell.childNodes, { depth: -1, quotes: 0 }, options);
        // Word cannot open a cell that ends with a table, or has nothing.
        if (!(children.at(-1) instanceof Paragraph)) children.push(new Paragraph({}));
        return new TableCell({
          children,
          margins: { top: 60, bottom: 60, left: 120, right: 120 },
          ...(cell.localName === 'th' ? { shading: GREY } : {}),
        });
      });
      while (cells.length < columns) cells.push(new TableCell({ children: [new Paragraph({})] }));
      return new TableRow({ children: cells, tableHeader: i === 0 && row.querySelector('th') !== null });
    });
    const table = new Table({
      rows: made,
      width: { size: 100, type: WidthType.PERCENTAGE },
      columnWidths: Array.from({ length: columns }, () => Math.floor(9000 / columns)),
      visuallyRightToLeft: isRightToLeft(node.textContent ?? ''),
    });
    return [table, new Paragraph({ spacing: { after: place.depth >= 0 ? 0 : 80 } })];
  }
}

export async function buildDocx({ title, block }: ExportNote): Promise<Uint8Array> {
  const body = prepare(block);
  const pictures = new Map<Element, Picture>();
  for (const node of body.querySelectorAll<HTMLImageElement | SVGSVGElement>('img, svg')) {
    if (node.parentElement?.closest('svg')) continue;
    const address = node instanceof HTMLImageElement ? node.src : svgAddress(node);
    const picture = await readPicture(address).catch(() => undefined);
    if (picture) pictures.set(node, picture);
  }
  const writer = new Writer(pictures);
  const children = writer.blocks(body.childNodes, { depth: -1, quotes: 0 });
  const file = new Document({
    title: clean(title),
    creator: 'OneMark',
    numbering: { config: writer.numberings },
    styles: { default: { document: { run: { font: 'Calibri', size: 23 } } } },
    sections: [{ children }],
  });
  return new Uint8Array(await (await Packer.toBlob(file)).arrayBuffer());
}
