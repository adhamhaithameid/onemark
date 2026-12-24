/**
 * The width of a picture that stands alone. Markdown has no sizes, so the
 * picture becomes the `<img width>` that GitHub shows too. An Obsidian embed
 * keeps its own form, `![[a.png|300]]`.
 */
const MARKDOWN = /^!\[([^\]\n]*)\]\(<?([^()\s<>]+)>?(?:\s+"([^"\n]*)")?\)$/;
const EMBED = /^!\[\[([^[\]\n|]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp))(?:\|\d{1,4}(?:x\d{1,4})?)?\]\]$/i;
export const HTML_IMAGE = /^<img\s[^<>]*>$/i;

const MIN = 32;
const STEP = 20;

/** An entity such as `&amp;` means the same in Markdown and in HTML. */
const attribute = (text: string): string =>
  text.replace(/&(?!#?\w+;)|["<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c] as string);
/** `\]` and `\*` in Markdown are only the character. */
const plain = (text: string): string => text.replace(/\\([!-/:-@[-`{-~])/g, '$1');

/** The same picture with a width, or null when the text is not one picture. */
export function withWidth(source: string, width: number): string | null {
  const text = source.trim();
  const embed = EMBED.exec(text);
  if (embed) return `![[${embed[1]}|${width}]]`;
  const markdown = MARKDOWN.exec(text);
  if (markdown) {
    const [, alt = '', url = '', title] = markdown;
    const name = title === undefined ? '' : ` title="${attribute(plain(title))}"`;
    return `<img src="${plain(url).replace(/"/g, '%22')}" alt="${attribute(plain(alt))}"${name} width="${width}">`;
  }
  if (!HTML_IMAGE.test(text)) return null;
  // The height goes: with both, the picture would lose its shape.
  const rest = text.replace(/\s+(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi, '');
  return rest.replace(/\s*(\/?)>$/, (_, slash: string) => ` width="${width}"${slash && ' /'}>`);
}

/**
 * Puts a handle on the corner of the picture. `onWidth` gets the new width
 * once, at the end of a drag or after an arrow key.
 */
export function addSizeHandle(image: HTMLImageElement, onWidth: (width: number) => void): HTMLElement {
  const frame = document.createElement('span');
  frame.className = 'om-sized';
  image.replaceWith(frame);
  const handle = document.createElement('span');
  handle.className = 'om-size-handle';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'slider');
  handle.setAttribute('aria-label', 'Width of the picture');
  handle.setAttribute('aria-valuemin', String(MIN));
  frame.append(image, handle);

  const widest = (): number => Math.floor(frame.parentElement?.clientWidth || 1600);
  const now = (): number => Math.round(image.getBoundingClientRect().width);
  const fit = (width: number): number => Math.round(Math.max(MIN, Math.min(widest(), width)));
  const tell = (width = now()): void => {
    handle.setAttribute('aria-valuemax', String(widest()));
    handle.setAttribute('aria-valuenow', String(width));
  };
  tell();
  image.addEventListener('load', () => tell());

  let start: { x: number; width: number } | undefined;
  let wanted = 0;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no selection, no drag of the picture
    e.stopPropagation();
    handle.setPointerCapture?.(e.pointerId);
    start = { x: e.clientX, width: now() };
    wanted = start.width;
  });
  handle.addEventListener('pointermove', (e) => {
    if (!start) return;
    // The picture is in the middle, so each side moves half of the way.
    wanted = fit(start.width + 2 * (e.clientX - start.x));
    image.style.width = `${wanted}px`;
    image.style.height = 'auto';
    tell(wanted);
  });
  handle.addEventListener('pointerup', () => {
    const isChanged = start !== undefined && wanted !== start.width;
    start = undefined;
    if (isChanged) onWidth(wanted);
  });
  handle.addEventListener('pointercancel', () => {
    start = undefined;
    image.style.width = image.style.height = '';
    tell();
  });
  handle.addEventListener('click', (e) => e.stopPropagation());
  handle.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? STEP : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -STEP : 0;
    if (step === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const width = fit(now() + step);
    if (width !== now()) onWidth(width);
  });
  return handle;
}
