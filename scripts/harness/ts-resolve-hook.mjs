/**
 * Maps the TypeScript package's `.js` import specifiers to their `.ts`
 * sources for the kill -9 harness child, which imports the REAL storage
 * source under node --experimental-transform-types (Node 22 does not
 * rewrite the specifiers itself).
 */
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    const isRelativeJs =
      (specifier.startsWith('./') || specifier.startsWith('../')) && specifier.endsWith('.js');
    if (!isRelativeJs || !context.parentURL?.includes('/packages/')) throw error;
    return next(`${specifier.slice(0, -3)}.ts`, context);
  }
}
