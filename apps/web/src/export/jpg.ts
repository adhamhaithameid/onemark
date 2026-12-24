/** A note as one picture, drawn by the browser itself. */
import { canvasBytes, loadImage, prepare, type ExportNote } from './prepare.js';

const WIDTH = 800;
/** The highest canvas that every browser engine still draws. */
const TALLEST = 16_384;

export async function buildJpg({ block }: ExportNote, css: string): Promise<Uint8Array> {
  const article = document.createElement('article');
  article.className = 'markdown-body';
  article.append(...prepare(block).childNodes);
  const sheet = `${css}\n.markdown-body { box-sizing: border-box; width: ${WIDTH}px; padding: 32px; overflow-wrap: break-word; }`;

  // Measured in the page, but without the styles of the app.
  const host = document.createElement('div');
  host.style.cssText = `position: fixed; left: -${WIDTH * 2}px; top: 0; width: ${WIDTH}px; contain: strict; height: 1px;`;
  host.setAttribute('aria-hidden', 'true');
  const style = document.createElement('style');
  style.textContent = sheet;
  host.attachShadow({ mode: 'open' }).append(style, article);
  document.body.append(host);
  let height: number;
  let content: string;
  let background: string;
  try {
    await Promise.all([...article.querySelectorAll('img')].map((img) => img.decode().catch(() => undefined)));
    height = Math.ceil(article.getBoundingClientRect().height);
    background = getComputedStyle(article).backgroundColor;
    content = new XMLSerializer().serializeToString(article);
  } finally {
    host.remove();
  }
  if (height > TALLEST) throw new Error('the note is too long for one picture. Export it as a page or as PDF.');
  const scale = Math.min(2, TALLEST / height);
  const drawing =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}"><foreignObject width="100%" height="100%">` +
    `<style xmlns="http://www.w3.org/1999/xhtml">${sheet.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}</style>${content}</foreignObject></svg>`;
  const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing)}`);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(WIDTH * scale);
  canvas.height = Math.round(height * scale);
  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('this device cannot draw the picture');
  // JPG has no transparency: without this, a gap would be black.
  pen.fillStyle = background;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvasBytes(canvas, 'image/jpeg');
}
