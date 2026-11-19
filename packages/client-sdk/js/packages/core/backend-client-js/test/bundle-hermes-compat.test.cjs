/**
 * Bundle compatibility test — Hermes, browser CSP, and React Native resolution.
 *
 * Three constraints, each verified against the relevant dist file:
 *
 * 1. `dist/index.cjs` contains no `import(` expression.
 *    hermesc (the Hermes bytecode compiler used by React Native release
 *    builds) rejects `import()` at parse time, before dead-code elimination.
 *
 * 2. `dist/index.cjs` contains no `new Function(` call.
 *    Browsers with a strict Content-Security-Policy (no `'unsafe-eval'`)
 *    block `new Function()` identically to `eval()` at runtime.
 *
 * 3. `package.json` `exports` has a `"react-native"` condition for both `.`
 *    and `./cors`, resolving to the Hermes-safe CJS bundle. Metro (React
 *    Native's bundler) checks `"react-native"` before `"import"`/`"require"`
 *    by default. Without this condition, Metro with `unstable_enablePackageExports`
 *    enabled (the default on Expo SDK 55+) resolves the ESM bundle, which may
 *    contain `import()` that hermesc fails to parse.
 *
 * Run with: node test/bundle-hermes-compat.test.cjs
 */

const assert = require('assert')
const fs = require('fs')
const path = require('path')

console.log('Testing bundle compatibility (Hermes / CSP / React Native)...\n')

const cjsPath = path.join(__dirname, '../dist/index.cjs')
const cjs = fs.readFileSync(cjsPath, 'utf8')

// Check 1: dist/index.cjs has no import() expressions (breaks hermesc / React Native)
assert.ok(
  !cjs.includes('import('),
  'dist/index.cjs contains import() — breaks hermesc (Hermes bytecode compiler for React Native)'
)
console.log('1. No import() expressions in dist/index.cjs')
console.log('   Hermes-safe (React Native compatible)\n')

// Check 2: dist/index.cjs has no new Function() (breaks browser strict CSP)
assert.ok(
  !cjs.includes('new Function('),
  'dist/index.cjs contains new Function() — breaks browser strict Content-Security-Policy (unsafe-eval)'
)
console.log('2. No new Function() in dist/index.cjs')
console.log('   CSP-safe (no unsafe-eval required)\n')

// Check 3: package.json `exports` has a `"react-native"` condition that
// resolves to the Hermes-safe CJS bundle. Without this, Metro on Expo SDK 55+
// (with unstable_enablePackageExports enabled by default) resolves the ESM
// bundle and ships its `import()` to hermesc, which fails at parse time.
const pkg = require('../package.json')
for (const entry of ['.', './cors']) {
  const conds = pkg.exports[entry]
  assert.ok(
    conds && typeof conds === 'object',
    `package.json exports["${entry}"] must be a conditions object`
  )
  assert.ok(
    conds['react-native'],
    `package.json exports["${entry}"] is missing the "react-native" condition — ` +
      `Metro resolves the ESM bundle by default, which contains import() and breaks hermesc. See issue #2380.`
  )
  const rnKeys = Object.keys(conds)
  const rnIdx = rnKeys.indexOf('react-native')
  const importIdx = rnKeys.indexOf('import')
  const requireIdx = rnKeys.indexOf('require')
  assert.ok(
    rnIdx < importIdx && rnIdx < requireIdx,
    `package.json exports["${entry}"]: "react-native" must appear before "import" and "require" — ` +
      `Node-style conditional exports resolve in key order.`
  )
  const rnTarget = conds['react-native'].default || conds['react-native']
  assert.ok(
    typeof rnTarget === 'string' && rnTarget.endsWith('.cjs'),
    `package.json exports["${entry}"]["react-native"] must resolve to a .cjs file (Hermes-safe). ` +
      `Got: ${JSON.stringify(rnTarget)}`
  )
}
console.log('3. package.json exports has "react-native" condition for "." and "./cors"')
console.log('   Metro resolves dist/*.cjs (Hermes-safe) instead of dist/*.mjs\n')

console.log('All bundle compatibility checks passed.')
