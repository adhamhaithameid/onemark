import sonarjs from 'eslint-plugin-sonarjs';
import tseslint from 'typescript-eslint';

/** Static analysis for the product code. Tests and scripts keep the type checker only. */
export default tseslint.config(
  { ignores: ['**/coverage/**', '**/target/**', '**/gen/**', '**/dist/**', '**/wasm/**', '**/node_modules/**', '**/*.test.ts', '**/test/**', 'apps/marketing/**', 'apps/web/spikes/**'] },
  {
    files: ['apps/web/src/**/*.ts', 'apps/web/service-worker/**/*.ts', 'packages/*/src/**/*.ts'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    plugins: { sonarjs },
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // No hole in the types.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'off', // noUncheckedIndexedAccess makes proven indexes need it
      '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
      // A lost promise is a lost error.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      // `this: void` cannot be written for the DOM and plugin types used here.
      '@typescript-eslint/unbound-method': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-unnecessary-type-assertion': 'off', // style; the compiler checks the types
      'prefer-const': ['error', { ignoreReadBeforeAssign: true }],
      '@typescript-eslint/require-await': 'off', // the storage interface is async for memory too
      // Markup goes through the sanitiser, never through a string by accident.
      'no-eval': 'error',
      'no-implied-eval': 'off',
      '@typescript-eslint/no-implied-eval': 'error',
      eqeqeq: ['error', 'always'],
      'no-console': ['error', { allow: ['warn', 'info', 'error'] }],
      'sonarjs/cognitive-complexity': ['error', 25],
      complexity: ['error', 30],
      'max-depth': ['error', 5],
      'max-params': ['error', 6],
    },
  },
  {
    // One flat switch over the node types of the engine. Each case is short, and
    // the CommonMark, GFM and GitHub parity suites cover all of them.
    files: ['packages/renderer/src/html.ts'],
    rules: { complexity: 'off', 'sonarjs/cognitive-complexity': 'off' },
  },
);
