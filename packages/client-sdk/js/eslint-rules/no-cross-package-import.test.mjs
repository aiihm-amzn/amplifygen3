import { mkdirSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'

import rule from './no-cross-package-import.mjs'

RuleTester.describe = (_name, fn) => fn()
RuleTester.it = (name, fn) => test(name, fn)
const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } })

// <root>/packages/a (a package) with src/x.ts, beside <root>/packages/b.
const root = mkdtempSync(join(tmpdir(), 'no-cross-package-import-'))
for (const pkg of ['a', 'b']) {
  mkdirSync(join(root, 'packages', pkg, 'src', 'lib'), { recursive: true })
  writeFileSync(join(root, 'packages', pkg, 'package.json'), '{}')
}
const filename = join(root, 'packages', 'a', 'src', 'lib', 'x.ts')

tester.run('no-cross-package-import', rule, {
  valid: [
    { code: "import { y } from './y'", filename },
    { code: "import { y } from '../y'", filename },
    { code: "import { y } from '../../package.json'", filename },
    { code: "import { y } from '@scope/b'", filename },
    { code: "const y = require('../../src/y')", filename },
    { code: "export { y } from './y'", filename },
    { code: "import y = require('./y')", filename },
    { code: "type Y = typeof import('./y')", filename },
  ],
  invalid: [
    { code: "import { y } from '../../../b/src/y'", filename, errors: [{ messageId: 'escapes' }] },
    { code: "export * from '../../../b'", filename, errors: [{ messageId: 'escapes' }] },
    { code: "const h = require('../../../../helper.cjs')", filename, errors: [{ messageId: 'escapes' }] },
    { code: "const m = import('../../../b/src/y')", filename, errors: [{ messageId: 'escapes' }] },
    { code: "import y = require('../../../b/src/y')", filename, errors: [{ messageId: 'escapes' }] },
    { code: "type Y = typeof import('../../../b/src/y')", filename, errors: [{ messageId: 'escapes' }] },
  ],
})
