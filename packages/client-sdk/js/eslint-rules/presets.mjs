// The base rule sets the workspace config lints TypeScript and JavaScript with: @eslint/js and
// typescript-eslint recommended, plus the overrides below, then eslint-config-prettier last so
// formatting stays Prettier's. These are the rules the workspace linted with under Nx's
// flat/typescript and flat/javascript presets, minus three entries typescript-eslint 8 retired:
// `no-parameter-properties` (removed), `no-var-requires` (deprecated; `no-require-imports` is off
// here) and `no-empty-interface` (deprecated; recommended's `no-empty-object-type` replaces it).
import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const TS_FILES = ['**/*.ts', '**/*.tsx', '**/*.cts', '**/*.mts']
const JS_FILES = ['**/*.js', '**/*.jsx', '**/*.cjs', '**/*.mjs']

const sharedRules = {
  '@typescript-eslint/explicit-member-accessibility': 'off',
  '@typescript-eslint/explicit-module-boundary-types': 'off',
  '@typescript-eslint/explicit-function-return-type': 'off',
  '@typescript-eslint/no-non-null-assertion': 'warn',
  '@typescript-eslint/adjacent-overload-signatures': 'error',
  '@typescript-eslint/prefer-namespace-keyword': 'error',
  'no-empty-function': 'off',
  '@typescript-eslint/no-empty-function': 'error',
  '@typescript-eslint/no-inferrable-types': 'error',
  '@typescript-eslint/no-unused-vars': 'warn',
  '@typescript-eslint/no-explicit-any': 'warn',
  '@typescript-eslint/no-require-imports': 'off',
}

/**
 * @param {string} tsconfigRootDir The workspace root, for typescript-eslint's parser.
 */
export function typescript(tsconfigRootDir) {
  return tseslint.config(
    { files: TS_FILES, extends: [js.configs.recommended, ...tseslint.configs.recommended] },
    {
      files: TS_FILES,
      plugins: { '@typescript-eslint': tseslint.plugin },
      languageOptions: {
        parser: tseslint.parser,
        ecmaVersion: 2020,
        sourceType: 'module',
        parserOptions: { tsconfigRootDir },
      },
    },
    { files: TS_FILES, rules: sharedRules },
    prettier,
  )
}

export function javascript() {
  return tseslint.config(
    { files: JS_FILES, extends: [js.configs.recommended, ...tseslint.configs.recommended] },
    {
      files: JS_FILES,
      plugins: { '@typescript-eslint': tseslint.plugin },
      languageOptions: {
        parser: tseslint.parser,
        ecmaVersion: 2020,
        sourceType: 'module',
        globals: { ...globals.browser, ...globals.node },
      },
    },
    { files: JS_FILES, rules: sharedRules },
    prettier,
  )
}
