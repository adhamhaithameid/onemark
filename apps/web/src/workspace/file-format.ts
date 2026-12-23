/**
 * How a file stores its text. The editor works with `\n` only; the file keeps
 * the line ends and the byte order mark it came with. Without this, one typed
 * letter in a Windows file would change every line in `git diff`.
 */
export interface FileFormat {
  bom: boolean;
  lineEnd: '\n' | '\r\n' | '\r';
}

export const NEW_FILE: FileFormat = { bom: false, lineEnd: '\n' };

/** The format of a file. In a file with mixed line ends, the most common wins. */
export function formatOf(file: string): FileFormat {
  const crlf = file.match(/\r\n/g)?.length ?? 0;
  const lf = (file.match(/\n/g)?.length ?? 0) - crlf;
  const cr = (file.match(/\r/g)?.length ?? 0) - crlf;
  const lineEnd = crlf > lf && crlf >= cr ? '\r\n' : cr > lf ? '\r' : '\n';
  return { bom: file.startsWith('\ufeff'), lineEnd };
}

export function toEditor(file: string): string {
  return file.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
}

export function toFile(text: string, format: FileFormat): string {
  const body = format.lineEnd === '\n' ? text : text.replace(/\n/g, format.lineEnd);
  return format.bom ? `\ufeff${body}` : body;
}
