import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import globals from 'globals'
import tseslint from 'typescript-eslint'

import importStyle from '../../../eslint-rules/import-style.mjs'
import noDanglingTsdoc from '../../../eslint-rules/no-dangling-tsdoc.mjs'
import oneLocalMode from '../../../eslint-rules/one-local-mode.mjs'

export default [
  {
    ignores: [
      '**/*.md',
      'test/__snapshots__/**',
      'example/**',
      'dist/**',
      'docs/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      'comma-dangle': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      // `_`-prefixed identifiers are intentionally unused (they document API
      // surface on stub methods that deliberately throw for backend-disabled
      // features). See the matching rule in the workspace-root eslint config.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  // Server-only boundary guardrail. The `/server` entrypoint
  // (`src/server/index.ts`) is server-only: it holds the secret-key surface
  // (`createServerAdmin`) and the SSR session reader. A client-reachable module
  // must never import it, or a secret key could be pulled into a browser bundle.
  // The server code itself (`src/server/**`) is exempt. Tests live under `test/`
  // (outside `src/`) and so are not matched here.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/server/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/server', '**/server/*'],
              message:
                'The /server entrypoint is server-only (secret-key surface). Do not import it from a client-reachable module; keep secret-key code out of browser bundles.',
            },
          ],
        },
      ],
    },
  },
  // Test files and codegen scripts: many were carried over from supabase-js and
  // are kept close to their original form; they run in Node and lean on `any`, ts-comment escapes, and
  // require(). Relax those rules rather than rewriting inherited test code.
  {
    files: [
      'test/**/*.{ts,tsx,js,cjs,mjs}',
      '**/*.test.ts',
      '**/*.spec.ts',
      '**/*.config.{js,cjs,mjs,ts,mts}',
    ],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'no-prototype-builtins': 'off',
      'no-undef': 'off',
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
