/**
 * Build-time guard: every browser entry bundles for the browser without a Node-only module.
 *
 * Each entry in package.json `exports` except `server` is imported by package name, the way an
 * app writes it, and bundled for the browser from the built `dist/`, ESM and CJS. One Node-only
 * import anywhere in that graph (a dynamic `import('@aws-sdk/credential-providers')` in a chunk
 * the root entry reaches, or a dependency that needs `node:fs`) breaks every browser app's build:
 * Turbopack panics and webpack fails to resolve the builtin. Only `server` may reach them.
 *
 * Each of those entries is also built with Vite (Rollup) from its `import` target, which rejects
 * a named import from a module a dependency's `browser` field maps to `false` (esbuild accepts
 * it), and with webpack, which rejects a `node:` import that both of those pass. The fixture
 * cases prove each check still rejects its graph.
 */
import { readFileSync } from 'fs'
import { basename } from 'path'
import { join } from 'path'
import { afterAll } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { it } from 'vitest'

const {
  nodeOnlyImportsInBrowserBundle,
  viteBuildErrors,
  webpackBuildErrors,
  BROWSER_FALSE_FIXTURES,
  NODE_SCHEME_FIXTURES,
  stopBundler,
} = require('../../../../browser-bundle-check.cjs')

const PKG = '@aws-amplifygen3/auth-js'
const PKG_ROOT = join(__dirname, '..')
const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'))

// Every subpath in `exports` except `/server`, so a new entry is gated without editing this list.
const BROWSER_ENTRIES = Object.keys(pkg.exports)
  .filter((k) => k !== './server' && k !== './package.json' && !k.includes('*'))
  .map((k) => k.slice(1))

// The built file an app's `import` (or `require`) of an entry resolves to.
const entryFile = (subpath: string, kind: 'import' | 'require' = 'import'): string =>
  join(PKG_ROOT, pkg.exports[`.${subpath}`][kind].default)

// The optional peer, with its subpaths (`react/jsx-runtime`): an app importing the react entry
// supplies React itself. esbuild takes the bare name instead, which covers the subpaths.
const REACT_PEER = [/^react(\/|$)/]

// A Vite or webpack build of one entry takes about a second; the default 5 s is tight under
// coverage.
const BUILD_TIMEOUT_MS = 60_000

// [file name for the test title, absolute path]
const fixtureCases = (fixtures: string[]): [string, string][] =>
  fixtures.map((f) => [basename(f), f])

const bundle = (subpath: string, kind: 'import' | 'require'): Promise<string[]> =>
  nodeOnlyImportsInBrowserBundle(`${PKG}${subpath}`, {
    resolveDir: PKG_ROOT,
    kind,
    // REACT_PEER, in esbuild's form.
    external: ['react'],
  })

afterAll(() => stopBundler())

// [entry, `exports` condition] for each browser entry, ESM and CJS.
const cases = BROWSER_ENTRIES.flatMap((e) => [
  [e, 'import'],
  [e, 'require'],
]) as [string, 'import' | 'require'][]

describe('browser entries', () => {
  it('finds the Node credential chain from the server entry (the check works)', async () => {
    const found = await bundle('/server', 'import')
    expect(found.some((line) => line.endsWith(' -> @aws-sdk/credential-providers'))).toBe(true)
  })

  it.each(cases)(
    `${PKG}%s via %s bundles for the browser with no Node-only module`,
    async (subpath, kind) => {
      expect(await bundle(subpath, kind)).toEqual([])
    }
  )
})

describe('browser entries, Vite (Rollup) build', () => {
  it.each(fixtureCases(BROWSER_FALSE_FIXTURES))(
    'rejects a named import from a browser-`false` module, %s (the check works)',
    async (_name, fixture) => {
      const errors = await viteBuildErrors(fixture, { root: PKG_ROOT })
      expect(errors.join('\n')).toContain('is not exported by "__vite-browser-external"')
    },
    BUILD_TIMEOUT_MS
  )

  it.each(BROWSER_ENTRIES)(
    `${PKG}%s builds with Vite for the browser`,
    async (subpath) => {
      expect(
        await viteBuildErrors(entryFile(subpath), { root: PKG_ROOT, external: REACT_PEER })
      ).toEqual([])
    },
    BUILD_TIMEOUT_MS
  )
})

describe('browser entries, webpack build', () => {
  it.each(fixtureCases(NODE_SCHEME_FIXTURES))(
    'rejects a `node:` import the esbuild scan and Vite pass, %s (the check works)',
    async (_name, fixture) => {
      const errors = await webpackBuildErrors(fixture)
      expect(errors.join('\n')).toContain('UnhandledSchemeError')
    },
    BUILD_TIMEOUT_MS
  )

  // Why the webpack check exists: if either of these starts rejecting a fixture, the docs that
  // say webpack alone catches it are wrong.
  it.each(fixtureCases(NODE_SCHEME_FIXTURES))(
    'the esbuild scan and Vite both pass %s',
    async (_name, fixture) => {
      expect(
        await nodeOnlyImportsInBrowserBundle(fixture, { resolveDir: PKG_ROOT, kind: 'import' })
      ).toEqual([])
      expect(await viteBuildErrors(fixture, { root: PKG_ROOT })).toEqual([])
    },
    BUILD_TIMEOUT_MS
  )

  it.each(cases)(
    `${PKG}%s via %s builds with webpack for the browser`,
    async (subpath, kind) => {
      expect(await webpackBuildErrors(entryFile(subpath, kind), { external: REACT_PEER })).toEqual(
        []
      )
    },
    BUILD_TIMEOUT_MS
  )
})
