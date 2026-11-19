// The import style every package here lints with: one import statement per binding, sorted by
// simple-import-sort. `eslint --fix` rewrites a file into this shape. The workspace config and
// the packages with their own config (auth-js, db-js) all spread this block.
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import tseslint from 'typescript-eslint'

import oneImportPerBinding from './one-import-per-binding.mjs'

export default {
  files: ['**/*.{ts,tsx,mts,cts,js,jsx,mjs}'],
  languageOptions: { parser: tseslint.parser },
  plugins: {
    'simple-import-sort': simpleImportSort,
    local: { rules: { 'one-import-per-binding': oneImportPerBinding } },
  },
  rules: {
    'local/one-import-per-binding': 'error',
    'simple-import-sort/imports': 'error',
  },
}
