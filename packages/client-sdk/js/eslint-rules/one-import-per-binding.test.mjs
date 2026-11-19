import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Linter } from 'eslint'
import { RuleTester } from 'eslint'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import tseslint from 'typescript-eslint'

import rule from './one-import-per-binding.mjs'

RuleTester.describe = (_name, fn) => fn()
RuleTester.it = (name, fn) => test(name, fn)
const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } })

tester.run('one-import-per-binding', rule, {
  valid: [
    "import { a } from 'x'",
    "import 'x'",
    "import type { T } from 'x'",
    // An inline type specifier stays inline: under verbatimModuleSyntax, `import type` would drop
    // the module load.
    "import { type T } from 'x'",
    "import * as ns from 'x'\nimport d from 'x'\nimport { a } from 'x'",
    // Type statements and value statements are separate runs.
    "import type { B } from 'x'\nimport { a } from 'x'",
    // A comment between statements ends a run.
    "import { b } from 'x'\n// why\nimport { a } from 'x'",
  ],
  invalid: [
    {
      code: "import { a, b } from 'x';",
      output: "import { a } from 'x';\nimport { b } from 'x';",
      errors: 1,
    },
    // A file without semicolons stays without them.
    {
      code: "import { a, b } from 'x'",
      output: "import { a } from 'x'\nimport { b } from 'x'",
      errors: 1,
    },
    {
      code: "import d, { a } from 'x'",
      output: "import d from 'x'\nimport { a } from 'x'",
      errors: 1,
    },
    {
      code: "import type { A, B } from 'x'",
      output: "import type { A } from 'x'\nimport type { B } from 'x'",
      errors: 1,
    },
    {
      code: "import d, { type T, a } from 'x'",
      output: "import d from 'x'\nimport { type T } from 'x'\nimport { a } from 'x'",
      errors: 1,
    },
    // A value import of a binding named `type` keeps its keyword-like name.
    {
      code: "import { type as t, b } from 'x'",
      output: "import { type as t } from 'x'\nimport { b } from 'x'",
      errors: 1,
    },
    {
      code: "import { a, b } from './x.json' with { type: 'json' }",
      output:
        "import { a } from './x.json' with { type: 'json' }\nimport { b } from './x.json' with { type: 'json' }",
      errors: 1,
    },
    // A comment inside the braces, or trailing on the same line, is reported but not rewritten,
    // so it is never lost or moved onto the wrong binding.
    { code: "import {\n  a, // why\n  b,\n} from 'x'", output: null, errors: 1 },
    { code: "import { a, b } from 'x' // keep a", output: null, errors: 1 },
    {
      code: "import { b } from 'x'\nimport { a } from 'x'",
      output: "import { a } from 'x'\nimport { b } from 'x'",
      errors: 1,
    },
    // A comment attached to the run (on the line above it, or after its last statement) would
    // stay put while the statements move, so the order is reported but not rewritten.
    { code: "// for b\nimport { b } from 'x'\nimport { a } from 'x'", output: null, errors: 1 },
    { code: "import { b } from 'x'\nimport { a } from 'x' // for a", output: null, errors: 1 },
    // A comment trailing the statement above the run belongs to that statement.
    {
      code: "import { z } from 'y' // note on y\nimport { b } from 'x'\nimport { a } from 'x'",
      output: "import { z } from 'y' // note on y\nimport { a } from 'x'\nimport { b } from 'x'",
      errors: 1,
    },
    // A comment separated from the run by a blank line is not attached to it.
    {
      code: "// header\n\nimport { b } from 'x'\nimport { a } from 'x'",
      output: "// header\n\nimport { a } from 'x'\nimport { b } from 'x'",
      errors: 1,
    },
    // Ordered by imported name, numerically, as simple-import-sort orders specifiers.
    {
      code: "import { b as y } from 'x'\nimport { a as z } from 'x'",
      output: "import { a as z } from 'x'\nimport { b as y } from 'x'",
      errors: 1,
    },
    {
      code: "import { b10 } from 'x'\nimport { b2 } from 'x'",
      output: "import { b2 } from 'x'\nimport { b10 } from 'x'",
      errors: 1,
    },
  ],
})

// Both rules fix the same statements; their orders must agree or --fix never settles.
const config = [
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    plugins: {
      'simple-import-sort': simpleImportSort,
      local: { rules: { 'one-import-per-binding': rule } },
    },
    rules: { 'local/one-import-per-binding': 'error', 'simple-import-sort/imports': 'error' },
  },
]

function fixWithBoth(code) {
  const linter = new Linter({ configType: 'flat' })
  const { messages, output } = linter.verifyAndFix(code, config, { filename: 'f.ts' })
  assert.deepEqual(messages, [])
  return output
}

test('agrees with simple-import-sort on same-module order', () => {
  assert.equal(
    fixWithBoth("import d, * as ns from 'x'\nimport { b, a } from 'x'\n"),
    "import * as ns from 'x'\nimport d from 'x'\nimport { a } from 'x'\nimport { b } from 'x'\n"
  )
})

test('agrees with simple-import-sort on aliases, numbers and type statements', () => {
  const code =
    "import { b10, b2 } from 'x'\nimport { a as z } from 'x'\nimport type { Y, X } from 'x'\nimport { type T } from 'x'\n"
  const once = fixWithBoth(code)
  assert.equal(fixWithBoth(once), once)
  assert.equal(
    once,
    "import type { X } from 'x'\nimport type { Y } from 'x'\nimport { a as z } from 'x'\nimport { b2 } from 'x'\nimport { b10 } from 'x'\nimport { type T } from 'x'\n"
  )
})
