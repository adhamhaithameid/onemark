import { register } from 'node:module';

/** Chains the .js-to-.ts resolver for the harness child (onemark-76u.5.2). */
register(new URL('./ts-resolve-hook.mjs', import.meta.url));
