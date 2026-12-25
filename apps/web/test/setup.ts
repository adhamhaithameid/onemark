/** jsdom has no layout and leaves these out. The editor asks for them when it measures. */
if (typeof Range === 'function') {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
}
