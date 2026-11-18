// The console-credential guard, over the SDK source AND its example apps. The main lint
// configs ignore the examples (their own configs need deps this workspace does not install),
// but customers copy them, so this config parses them with nothing but this one rule.
import tseslint from 'typescript-eslint'

import noConsoleCredential from './eslint-rules/no-console-credential.mjs'

export default [
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/build/**',
      '**/test/**',
      '**/tests/**',
    ],
  },
  {
    files: ['packages/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    plugins: {
      // Loaded, not enabled, so the source's `eslint-disable` comments name rules that exist.
      '@typescript-eslint': tseslint.plugin,
      workspace: { rules: { 'no-console-credential': noConsoleCredential } },
    },
    rules: { 'workspace/no-console-credential': 'error' },
  },
]
