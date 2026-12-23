/** Daily notes and templates, with the words that Obsidian replaces. */
export const TEMPLATE_FOLDER = 'Templates';
export const DAILY_FOLDER = 'Daily';
/** The template of a new daily note, when there is one. */
export const DAILY_TEMPLATE = `${TEMPLATE_FOLDER}/Daily.md`;

const two = (value: number): string => String(value).padStart(2, '0');

/** `YYYY-MM-DD`: it sorts by date in every program. */
export const isoDate = (when: Date): string => `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())}`;
const clock = (when: Date): string => `${two(when.getHours())}:${two(when.getMinutes())}`;

/** The parts of Moment's formats that a note needs; other signs stay. */
function written(format: string, when: Date): string {
  const long = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat(undefined, { ...options, numberingSystem: 'latn' }).format(when);
  const parts: Readonly<Record<string, () => string>> = {
    YYYY: () => String(when.getFullYear()),
    MMMM: () => long({ month: 'long' }),
    MMM: () => long({ month: 'short' }),
    MM: () => two(when.getMonth() + 1),
    DD: () => two(when.getDate()),
    D: () => String(when.getDate()),
    dddd: () => long({ weekday: 'long' }),
    ddd: () => long({ weekday: 'short' }),
    HH: () => two(when.getHours()),
    mm: () => two(when.getMinutes()),
  };
  return format.replace(/YYYY|MMMM|MMM|MM|DD|D|dddd|ddd|HH|mm/g, (part) => (parts[part] as () => string)());
}

/** Replaces `{{title}}`, `{{date}}`, `{{time}}` and `{{date:YYYY-MM-DD}}`. */
export const fillTemplate = (text: string, title: string, when = new Date()): string =>
  text.replace(/\{\{\s*(title|date|time)\s*(?::([^{}]*))?\}\}/gi, (_, name: string, format: string | undefined) => {
    if (name.toLowerCase() === 'title') return title;
    if (format) return written(format.trim(), when);
    return name.toLowerCase() === 'date' ? isoDate(when) : clock(when);
  });
