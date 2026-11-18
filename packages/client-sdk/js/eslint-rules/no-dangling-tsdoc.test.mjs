import { test } from 'node:test'

import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'

import rule from './no-dangling-tsdoc.mjs'

RuleTester.describe = (_name, fn) => fn()
RuleTester.it = (name, fn) => test(name, fn)
const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } })

tester.run('no-dangling-tsdoc', rule, {
  valid: [
    { code: '/** Adds. */\nexport function add() {}\n/** Subtracts. */\nexport function sub() {}' },
    // a plain block or a line comment between two declarations' docs is not TSDoc
    { code: '/* license */\n/** Adds. */\nexport function add() {}' },
    { code: '/** Adds. */\n// note\nexport function add() {}' },
    // a module header opens the file; TypeScript keeps it as a detached comment
    { code: '/**\n * Helpers for X.\n */\n\n/** Adds. */\nexport function add() {}' },
    // a banner (`/**...` with more stars) is not a TSDoc block
    { code: '/*********\n * banner\n *********/\n/** Adds. */\nexport function add() {}' },
  ],
  invalid: [
    // backend-client-js helpers.ts: readRequiredEnv's doc landed above readOptionalEnv's
    {
      code: 'export function validate() {}\n\n/**\n * Read a required variable.\n */\n/** The trimmed value. */\nexport function readOptionalEnv() {}',
      errors: [{ messageId: 'dangling', line: 3 }],
    },
    {
      code: 'const a = 1\n/** One. */\n\n   /** Two. */\nconst b = 2',
      errors: [{ messageId: 'dangling', line: 2 }],
    },
  ],
})
