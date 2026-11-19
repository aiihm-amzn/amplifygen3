import globals from 'globals'

import importStyle from './eslint-rules/import-style.mjs'
import noCrossPackageImport from './eslint-rules/no-cross-package-import.mjs'
import noDanglingTsdoc from './eslint-rules/no-dangling-tsdoc.mjs'
import oneLocalMode from './eslint-rules/one-local-mode.mjs'
import { javascript } from './eslint-rules/presets.mjs'
import { typescript } from './eslint-rules/presets.mjs'

export default [
  {
    ignores: [
      '**/dist',
      '**/node_modules',
      '**/coverage',
      '**/build',
      '**/.next',
      '**/out-tsc',
      // Standalone test-integration and example apps: each carries its own
      // package.json, tooling, and (expo/next) its own eslint config that
      // references deps not installed in this workspace. eslint's nested-config
      // resolution otherwise descends into them and fails to resolve those
      // configs, so exclude them from the SDK's own lint.
      '**/test/integration/**',
      '**/example/**',
      '**/examples/**',
    ],
  },
  ...typescript(import.meta.dirname),
  ...javascript(),
  // Registered for every file, so a block may name the rule whatever extensions it matches.
  {
    plugins: {
      workspace: {
        rules: {
          'no-cross-package-import': noCrossPackageImport,
          'no-dangling-tsdoc': noDanglingTsdoc,
          'one-local-mode': oneLocalMode,
        },
      },
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      'workspace/no-cross-package-import': 'error',
    },
  },
  // Local mode is decided only through auth-js isLocalMode (eslint-rules/one-local-mode.mjs).
  { files: ['packages/core/*/src/**/*.ts'], rules: { 'workspace/one-local-mode': 'error' } },
  // A TSDoc block cut off from its declaration by another drops out of the .d.ts
  // (eslint-rules/no-dangling-tsdoc.mjs).
  { files: ['packages/core/*/src/**/*.ts'], rules: { 'workspace/no-dangling-tsdoc': 'error' } },
  // Server-only boundary guardrail (backend-client-js). `@aws-amplifygen3/auth-js/server`
  // holds the service_role surface (`createServerAdmin`, plus the SSR session
  // reader); it must never be reachable from a client-bundled module, or
  // server-only admin code could be pulled into a browser build. Client-reachable
  // source may not import a `/server` subpath.
  // backend-client-js ships no `/server` entrypoint today; the `@aws-amplifygen3/backend-client-js/server`
  // path and the `src/server.ts` exemption keep the guard in place if one returns.
  // (auth-js has its own standalone eslint config carrying the same guard.)
  {
    files: ['packages/core/backend-client-js/src/**/*.ts'],
    ignores: ['packages/core/backend-client-js/src/server.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@aws-amplifygen3/auth-js/server',
              message:
                'Server-only secret-key surface. Do not import it from a client-reachable module; keep secret-key code out of browser bundles. Move server code behind the /server entrypoint.',
            },
            {
              name: '@aws-amplifygen3/backend-client-js/server',
              message:
                'Server-only secret-key surface. Do not import it from a client-reachable module; keep secret-key code out of browser bundles. Move server code behind the /server entrypoint.',
            },
          ],
          patterns: [
            {
              group: ['**/server', '**/server.js', '**/server.ts'],
              message:
                'The /server entrypoint is server-only (secret-key surface). Do not import it from a client-reachable module; keep secret-key code out of browser bundles.',
            },
          ],
        },
      ],
    },
  },
  // Treat a leading underscore as "intentionally unused" for args, caught
  // errors, and destructured rest siblings. The SDK uses `_`-prefixed
  // parameters to document API surface on stub methods that deliberately throw
  // (e.g. backend-disabled auth features), so these are intent, not dead code.
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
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
  // Test files: many tests were carried over from supabase-js and are kept close
  // to their original form rather than rewritten. They lean on `any`,
  // `@ts-expect-error`/`@ts-ignore`, empty mock bodies, and type-only
  // declarations (`let x: T` fed to `expectType<TypeEqual<...>>`, which the
  // no-unassigned-vars rule misreads as a defect). Relax those rules for tests
  // rather than rewriting inherited test code.
  {
    files: [
      '**/test/**/*.{ts,tsx,js,jsx,mjs,cjs}',
      '**/*.test.{ts,tsx,js,jsx,mjs,cjs}',
      '**/*.test-d.{ts,tsx}',
      '**/*.spec.{ts,tsx,js,jsx,mjs,cjs}',
    ],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-unused-expressions': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      // Type-level tests sometimes annotate a variable deliberately (e.g.
      // `const col: string = 'message'` to force a dynamic-string overload
      // instead of the inferred literal type), which this stylistic rule would
      // otherwise flag.
      '@typescript-eslint/no-inferrable-types': 'off',
      'no-unassigned-vars': 'off',
      'no-prototype-builtins': 'off',
      'no-empty': 'off',
    },
  },
  // Build/tooling config files and codegen scripts run in Node (CommonJS for
  // the .js/.cjs ones), so give them Node globals and allow require/module.
  {
    files: [
      '**/*.config.{js,cjs,mjs,ts,mts}',
      // The shared browser-bundle check the browser-bundle tests load.
      'browser-bundle-check.cjs',
      '**/scripts/**/*.{js,cjs,mjs}',
      '**/test/**/generate-*.{js,cjs}',
    ],
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      'no-undef': 'off',
      // Tooling reading a workspace-root module by relative path is not a
      // cross-project source import, which is what this rule is meant to police.
      'workspace/no-cross-package-import': 'off',
    },
  },
  importStyle,
]
