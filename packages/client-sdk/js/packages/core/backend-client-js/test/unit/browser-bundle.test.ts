/**
 * Build-time guard: every entry bundles for the browser without a Node-only module.
 *
 * Each entry in package.json `exports` is imported by package name, the way an app writes it,
 * and bundled for the browser from the built `dist/`, ESM and CJS, together with the
 * `@aws-amplifygen3/auth-js` and `@aws-amplifygen3/postgrest-js` builds it loads. One Node-only
 * import anywhere in that graph breaks every browser app that imports `createClient`: Turbopack
 * panics and webpack fails to resolve the builtin. The UMD bundle is checked separately
 * (umd-bundle.test.ts); it stubs the Node-only credential providers at build time.
 *
 * Each entry is also built with Vite (Rollup) from its `import` target, which rejects a named
 * import from a module a dependency's `browser` field maps to `false` (esbuild accepts it), and
 * with webpack, which rejects a `node:` import that both of those pass. The fixture cases prove
 * each check still rejects its graph.
 */
import { readFileSync } from 'fs'
import { basename } from 'path'
import { join } from 'path'
import { afterAll } from 'vitest'
import { expect } from 'vitest'
import { it } from 'vitest'

// The workspace-root test helper, not another project's source.
// eslint-disable-next-line workspace/no-cross-package-import
const helper = require('../../../../../browser-bundle-check.cjs')
const {
  nodeOnlyImportsInBrowserBundle,
  viteBuildErrors,
  webpackBuildErrors,
  BROWSER_FALSE_FIXTURES,
  NODE_SCHEME_FIXTURES,
  stopBundler,
} = helper

const PKG = '@aws-amplifygen3/backend-client-js'
const PKG_ROOT = join(__dirname, '..', '..')
const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'))

// Every subpath in `exports`, so a new entry is gated without editing this list.
const ENTRIES = Object.keys(pkg.exports)
  .filter((k) => k !== './package.json' && !k.includes('*'))
  .map((k) => k.slice(1))

afterAll(() => stopBundler())

const cases = ENTRIES.flatMap((e) => [
  [e, 'import'],
  [e, 'require'],
]) as [string, 'import' | 'require'][]

it.each(cases)(
  `${PKG}%s via %s bundles for the browser with no Node-only module`,
  async (subpath, kind) => {
    expect(
      await nodeOnlyImportsInBrowserBundle(`${PKG}${subpath}`, { resolveDir: PKG_ROOT, kind })
    ).toEqual([])
  }
)

// A Vite or webpack build of one entry takes about a second; the default 5 s is tight under
// coverage.
const BUILD_TIMEOUT_MS = 60_000

// The built file an app's `import` (or `require`) of an entry resolves to.
const entryFile = (subpath: string, kind: 'import' | 'require' = 'import'): string =>
  join(PKG_ROOT, pkg.exports[`.${subpath}`][kind].default)

// [file name for the test title, absolute path]
const fixtureCases = (fixtures: string[]): [string, string][] =>
  fixtures.map((f) => [basename(f), f])

it.each(fixtureCases(BROWSER_FALSE_FIXTURES))(
  'the Vite check rejects a named import from a browser-`false` module, %s (the check works)',
  async (_name, fixture) => {
    const errors = await viteBuildErrors(fixture, { root: PKG_ROOT })
    expect(errors.join('\n')).toContain('is not exported by "__vite-browser-external"')
  },
  BUILD_TIMEOUT_MS
)

it.each(ENTRIES)(
  `${PKG}%s builds with Vite for the browser`,
  async (subpath) => {
    expect(await viteBuildErrors(entryFile(subpath), { root: PKG_ROOT })).toEqual([])
  },
  BUILD_TIMEOUT_MS
)

it.each(fixtureCases(NODE_SCHEME_FIXTURES))(
  'the webpack check rejects a `node:` import the esbuild scan and Vite pass, %s (the check works)',
  async (_name, fixture) => {
    const errors = await webpackBuildErrors(fixture)
    expect(errors.join('\n')).toContain('UnhandledSchemeError')
  },
  BUILD_TIMEOUT_MS
)

it.each(cases)(
  `${PKG}%s via %s builds with webpack for the browser`,
  async (subpath, kind) => {
    expect(await webpackBuildErrors(entryFile(subpath, kind))).toEqual([])
  },
  BUILD_TIMEOUT_MS
)
