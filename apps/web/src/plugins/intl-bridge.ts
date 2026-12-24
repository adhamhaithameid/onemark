/**
 * QuickJS has no `Intl`. The browser has one, and it is pure: values in,
 * values out. This answers the calls of the box, for these methods only.
 */
type Formatter = Record<string, (...args: unknown[]) => unknown>;
type Class = new (locales?: unknown, options?: unknown) => Formatter;

const METHODS: Record<string, readonly string[]> = {
  Collator: ['compare', 'resolvedOptions'],
  DateTimeFormat: ['format', 'formatToParts', 'resolvedOptions'],
  ListFormat: ['format', 'formatToParts', 'resolvedOptions'],
  NumberFormat: ['format', 'formatToParts', 'resolvedOptions'],
  PluralRules: ['select', 'resolvedOptions'],
  RelativeTimeFormat: ['format', 'formatToParts', 'resolvedOptions'],
};
const MAX_KEPT = 50;

export function createIntlBridge(): (request: string) => string {
  // A sort compares many times with the same rules.
  const kept = new Map<string, Formatter>();
  return (request) => {
    const [name, locales, options, method, args] = JSON.parse(request) as [string, unknown, unknown, string, unknown[]];
    if (!Object.hasOwn(METHODS, name) || !METHODS[name]?.includes(method)) throw new Error(`no Intl.${name}.${method}`);
    const key = JSON.stringify([name, locales, options]);
    let formatter = kept.get(key);
    if (!formatter) {
      if (kept.size >= MAX_KEPT) kept.clear();
      const Intls = Intl as unknown as Record<string, Class>;
      formatter = new (Intls[name] as Class)(locales ?? undefined, options ?? undefined);
      kept.set(key, formatter);
    }
    const given = Array.isArray(args) ? args : [];
    return JSON.stringify((formatter[method] as (...all: unknown[]) => unknown).apply(formatter, given)) ?? 'null';
  };
}
