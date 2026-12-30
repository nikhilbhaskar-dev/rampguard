import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['**/dist/**', '**/coverage/**']),
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  { files: ['apps/demo-shop/web/**/*.{ts,tsx}', 'apps/dashboard/src/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
  {
    // Tests read JSON replies directly. A wrong shape fails the assertion instead.
    files: ['apps/*/test/**/*.ts', 'packages/sdk/test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
  {
    // The browser SDK may use evaluator types, but its code must never reach a browser.
    files: ['packages/sdk/src/browser.ts', 'packages/sdk/src/client-base.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [{ group: ['@rampguard/evaluator', './node.js'], allowTypeImports: true }] },
      ],
    },
  },
  {
    // The evaluator must stay pure: same input, same answer, no I/O.
    files: ['packages/evaluator/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: '^[^.]', message: 'The evaluator has no dependencies and does no I/O.' }] },
      ],
      'no-restricted-globals': ['error', 'Date', 'fetch', 'process', 'console'],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Decisions must be repeatable.' },
      ],
    },
  },
);
