import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Shared flat ESLint preset for the RecallRadar monorepo.
 * Dependency direction is enforced by eslint-plugin-boundaries; see AGENTS.md.
 */
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/.wrangler/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/drizzle/**',
      '**/*.config.js',
      '**/*.config.ts',
      '**/worker-configuration.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    },
    plugins: { boundaries },
    settings: {
      'import/resolver': {
        typescript: { alwaysTryTypes: true },
      },
      'boundaries/elements': [
        { type: 'core', pattern: 'packages/core/**' },
        { type: 'db', pattern: 'packages/db/**' },
        { type: 'ingest', pattern: 'packages/ingest/**' },
        { type: 'ui', pattern: 'packages/ui/**' },
        { type: 'config', pattern: 'packages/config/**' },
        { type: 'api', pattern: 'apps/api/**' },
        { type: 'web', pattern: 'apps/web/**' },
      ],
      'boundaries/ignore': ['**/*.test.ts', '**/*.test.tsx', '**/test/**', '**/tests/**'],
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            {
              from: { element: { type: 'core' } },
              allow: [{ to: { element: { type: 'core' } } }],
            },
            {
              from: { element: { type: 'db' } },
              allow: [{ to: { element: { type: 'db' } } }, { to: { element: { type: 'core' } } }],
            },
            {
              from: { element: { type: 'ingest' } },
              allow: [
                { to: { element: { type: 'ingest' } } },
                { to: { element: { type: 'core' } } },
                { to: { element: { type: 'db' } } },
              ],
            },
            {
              from: { element: { type: 'ui' } },
              allow: [{ to: { element: { type: 'ui' } } }, { to: { element: { type: 'core' } } }],
            },
            {
              from: { element: { type: 'api' } },
              allow: [
                { to: { element: { type: 'api' } } },
                { to: { element: { type: 'core' } } },
                { to: { element: { type: 'ingest' } } },
                { to: { element: { type: 'db' } } },
              ],
            },
            {
              from: { element: { type: 'web' } },
              allow: [
                { to: { element: { type: 'web' } } },
                { to: { element: { type: 'core' } } },
                { to: { element: { type: 'ui' } } },
              ],
            },
          ],
        },
      ],
      'boundaries/no-unknown': 'off',
      'boundaries/no-unknown-files': 'off',
    },
  },
);
