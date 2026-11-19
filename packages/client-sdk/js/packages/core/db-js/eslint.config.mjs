import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import globals from 'globals'
import tseslint from 'typescript-eslint'

import importStyle from '../../../eslint-rules/import-style.mjs'
import noDanglingTsdoc from '../../../eslint-rules/no-dangling-tsdoc.mjs'
import oneLocalMode from '../../../eslint-rules/one-local-mode.mjs'

export default [
  {
    ignores: ['**/*.md', 'dist/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['test/**/*.ts', '**/*.config.{js,cjs,mjs,ts,mts}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  importStyle,
  // Local mode is decided only through isLocalMode (eslint-rules/one-local-mode.mjs).
  {
    files: ['src/**/*.ts'],
    plugins: {
      workspace: {
        rules: { 'no-dangling-tsdoc': noDanglingTsdoc, 'one-local-mode': oneLocalMode },
      },
    },
    // and a TSDoc block cut off from its declaration drops out of the .d.ts (no-dangling-tsdoc.mjs)
    rules: { 'workspace/no-dangling-tsdoc': 'error', 'workspace/one-local-mode': 'error' },
  },
]
