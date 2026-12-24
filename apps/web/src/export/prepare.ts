/**
 * What every exported file needs: a copy of the note that works alone. Its
 * pictures are in it, and no link points to a place that the file lacks.
 */
export interface ExportNote {
  title: string;
  /** The drawn and sanitised note. */
  block: HTMLElement;
}

export interface Picture {
  type: 'png' | 'jpg' | 'gif';
  bytes: Uint8Array;
  width: number;
  height: number;
}

const WEB = /^(?:https?|mailto):/i;

export function prepare(block: HTMLElement): HTMLElement {
  const copy = block.cloneNode(true) as HTMLElement;
  for (const source of copy.querySelectorAll('source')) source.remove();
  for (const button of copy.querySelectorAll('button')) button.remove();
  // The hidden link of a heading keeps its place; the heading takes that over.
  for (const anchor of copy.querySelectorAll('a.anchor')) {
    if (anchor.id !== '' && anchor.parentElement && anchor.parentElement !== copy) anchor.parentElement.id ||= anchor.id;
    anchor.remove();
  }
  // The page may not load a picture from the web for a file: name it instead.
  for (const img of copy.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (src.startsWith('data:')) continue;
    const text = img.alt || src;
    if (WEB.test(src) && !img.closest('a')) {
      const link = document.createElement('a');
      link.href = src;
      link.textContent = text;
      img.replaceWith(link);
    } else img.replaceWith(text);
  }
  for (const link of copy.querySelectorAll('a')) {
    const href = link.getAttribute('href') ?? '';
    if (WEB.test(href)) continue;
    const target = href.startsWith('#') ? decode(href.slice(1)) : '';
    const at = target === '' ? undefined : [...copy.querySelectorAll('[id]')].find(({ id }) => id === target || id === `user-content-${target}`);
    if (at) link.setAttribute('href', `#${at.id}`);
    else link.replaceWith(...link.childNodes);
  }
  return copy;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** True for a text that starts with a letter of a right-to-left script. */
export const isRightToLeft = (text: string): boolean =>
  /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u.test(text);

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

/** An SVG in the page, as an address that an image can load. */
export function svgAddress(svg: SVGElement): string {
  const copy = svg.cloneNode(true) as SVGElement;
  const { width, height } = svgSize(svg);
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
}

function svgSize(svg: SVGElement): { width: number; height: number } {
  const box = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const side = (name: 'width' | 'height', at: number): number => {
    const value = svg.getAttribute(name) ?? '';
    const own = /^\d+(?:\.\d+)?(?:px)?$/.test(value) ? parseFloat(value) : 0;
    return Math.ceil(own || box[at] || 300);
  };
  return { width: side('width', 2), height: side('height', 3) };
}

export async function loadImage(address: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = address;
  await image.decode();
  return image;
}

export function canvasBytes(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg'): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
        else reject(new Error('the picture is too big for this device'));
      },
      type,
      0.92,
    );
  });
}

const PLAIN: Record<string, Picture['type']> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' };

/** The picture as a kind that every program reads; others become PNG. */
export async function readPicture(address: string): Promise<Picture> {
  const image = await loadImage(address);
  const { naturalWidth: width, naturalHeight: height } = image;
  if (width === 0 || height === 0) throw new Error('the picture has no size');
  const [, mime = '', body = ''] = /^data:([^;,]+);base64,(.*)$/s.exec(address) ?? [];
  const type = PLAIN[mime];
  if (type) return { type, bytes: fromBase64(body), width, height };
  // Twice the size, so a drawing stays sharp in print; at most 4096 pixels.
  const scale = Math.min(2, 4096 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { type: 'png', bytes: await canvasBytes(canvas, 'image/png'), width, height };
}
