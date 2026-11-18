/**
 * Bundle a published entry point for the browser, the way a customer's app build does, and
 * report every Node-only module the bundle would pull in.
 *
 * Bundlers (webpack, Turbopack, Vite) resolve a literal `import('pkg')` at build time even when
 * it only runs on a server, and follow every chunk an entry reaches. So one Node-only import
 * anywhere in a browser entry's graph breaks every browser app that imports it: Turbopack panics
 * and webpack fails to resolve `node:fs`. A green unit-test run proves none of that, because
 * the tests run on Node.
 *
 * The entry is resolved by package name through `exports` with the `browser` condition, from
 * the built `dist/` a customer installs, and bundled with esbuild (independent of the tsdown
 * build that produced it). Dependencies are bundled too, so a Node-only import inside one is
 * caught; only the listed `external` packages (optional peers such as react) are left out.
 *
 * `viteBuildErrors` (below) also builds each entry with Vite, because Rollup rejects graphs that
 * esbuild accepts, and `webpackBuildErrors` with webpack, which rejects graphs both accept.
 *
 * Lives at the workspace root because both auth-js and backend-client-js gate their browser
 * entries with it.
 */
const { builtinModules } = require('module')
const path = require('path')
const { promisify } = require('util')
const { stripVTControlCharacters } = require('util')
const esbuild = require('esbuild')

// Packages that are Node-only even though they publish a `browser` build (the
// `@aws-sdk/credential-providers` browser build resolves, but drops the Node chain the SDK uses).
const NODE_ONLY_PACKAGES = ['@aws-sdk/credential-providers']
const NODE_ONLY_PACKAGE = new RegExp(`^(${NODE_ONLY_PACKAGES.join('|')})(/|$)`)

const BUILTIN = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]))
const UNRESOLVED = /^Could not resolve "([^"]+)"/

const shortPath = (file) =>
  file.replace(/^.*\/node_modules\//, '').replace(/^.*\/packages\/core\//, '')

/**
 * @param {string} specifier - the import a customer writes, e.g. `@aws-amplifygen3/auth-js/client`
 * @param {object} opts
 * @param {string} opts.resolveDir - a directory the specifier resolves from (the package root:
 *   a package can import itself by name through its own `exports`)
 * @param {'import' | 'require'} opts.kind - which `exports` condition the customer's import hits
 * @param {string[]} [opts.external] - packages a browser app supplies itself (optional peers)
 * @returns {Promise<string[]>} one `importer -> module` line per Node-only import (empty = clean)
 */
async function nodeOnlyImportsInBrowserBundle(specifier, { resolveDir, kind, external = [] }) {
  const found = []
  const contents =
    kind === 'import'
      ? `export * from ${JSON.stringify(specifier)}`
      : `module.exports = require(${JSON.stringify(specifier)})`
  try {
    await esbuild.build({
      stdin: { contents, resolveDir, sourcefile: `<${kind} ${specifier}>` },
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'esm',
      logLevel: 'silent',
      external,
      plugins: [
        {
          // A Node-only package that resolves in a browser build: record it and stop there.
          name: 'record-node-only-packages',
          setup(build) {
            build.onResolve({ filter: NODE_ONLY_PACKAGE }, (args) => {
              found.push(`${shortPath(args.importer)} -> ${args.path}`)
              return { path: args.path, external: true }
            })
          },
        },
      ],
    })
  } catch (err) {
    // A Node builtin is left to esbuild's own resolution, so a dependency's `browser` field
    // mapping it away (`"crypto": false`) is honoured; one nothing maps away fails to resolve.
    for (const e of err.errors ?? [err]) {
      const module = e.text?.match(UNRESOLVED)?.[1]
      if (!module || !BUILTIN.has(module)) throw err
      found.push(`${shortPath(e.location.file)} -> ${module}`)
    }
  }
  return [...new Set(found)].sort()
}

/**
 * Positive controls for {@link viteBuildErrors}: each entry makes a named import from a module the
 * fixture package's `browser` field maps to `false`, one by relative path and one by bare
 * specifier. Vite with Rollup must reject both.
 */
const BROWSER_FALSE_FIXTURES = ['relative.js', 'bare.js'].map((entry) =>
  path.join(__dirname, 'browser-bundle-fixtures', 'browser-false', entry)
)

/**
 * Build one built entry for the browser with the workspace's Vite (`build()`, what `vite build`
 * runs) and return the build errors (empty = clean).
 *
 * esbuild replaces a module that a package's `browser` field maps to `false` with an empty one,
 * and a named import from it quietly becomes `undefined`. Rollup binds every named import in the
 * graph, including in modules reached only through `import()`, and Vite resolves a `false`
 * mapping to its empty `__vite-browser-external` module. So the same graph fails the app's build
 * with `"X" is not exported by "__vite-browser-external"` while the esbuild check passes.
 *
 * Covers Rollup semantics only: Vite 7 and earlier, and the frameworks built on them. It does not
 * model Rolldown (Vite 8), webpack or Turbopack. Rolldown accepts that graph, so a Rolldown-based
 * root `vite` would quietly pass every entry; each caller therefore also asserts that every
 * {@link BROWSER_FALSE_FIXTURES} entry fails.
 *
 * Under Vitest `NODE_ENV` is `test`, so Vite's `isProduction` is off and its browser-external
 * module throws on property access instead of being empty. Either form has only a default export,
 * so a named import from it fails the same way as in an app's `vite build`.
 *
 * @param {string} entryFile - absolute path of the built file (the `exports` `import` target)
 * @param {object} opts
 * @param {string} opts.root - the package root, so dependencies resolve as they do for the entry
 * @param {(string | RegExp)[]} [opts.external] - modules a browser app supplies itself (optional peers)
 * @returns {Promise<string[]>} the build's error messages
 */
async function viteBuildErrors(entryFile, { root, external = [] }) {
  // Vite ships ESM only.
  const { build } = await import('vite')
  try {
    await build({
      root,
      configFile: false,
      envDir: false,
      publicDir: false,
      logLevel: 'silent',
      // `emptyOutDir: false`: the default `outDir` is the package's own `dist/`.
      build: {
        write: false,
        emptyOutDir: false,
        minify: false,
        rollupOptions: { input: entryFile, external },
      },
    })
    return []
  } catch (err) {
    // Vite colours the message for a terminal.
    return [stripVTControlCharacters(String(err?.message ?? err))]
  }
}

/**
 * Positive controls for {@link webpackBuildErrors}: each entry reaches a `node:` builtin that the
 * esbuild scan and the Vite build both pass: one inside a `try` block, one that the fixture
 * package's `browser` field maps to `false`, and the `try` one again behind an unused re-export
 * of a `sideEffects: false` barrel. webpack must reject all three.
 */
const NODE_SCHEME_FIXTURES = ['try-import.js', 'browser-false.js', 'unused-reexport.js'].map(
  (entry) => path.join(__dirname, 'browser-bundle-fixtures', 'node-scheme', entry)
)

/**
 * Build one built entry for the browser with the workspace's webpack 5 at its defaults for
 * `mode: 'production'` and `target: 'web'`, without minification or the `sideEffects`
 * optimization, and return the build errors (empty = clean). `next build --webpack` adds its own
 * config on top and fails all three `node:` controls as well.
 *
 * webpack fails a browser build on any `node:` import (`UnhandledSchemeError`), inside a `try`
 * block or not, and before a `browser` field mapping it to `false` applies. esbuild does not
 * report an import it cannot resolve inside `try`, and esbuild and Vite both honour that
 * mapping, so the other two checks pass a graph that fails every webpack app's build. webpack is
 * also stricter than both on strict ESM: a relative or deep import must name its file extension,
 * and a named import from JSON fails.
 *
 * Every module the entry reaches is built, including chunks reached only through `import()`:
 * every export of the entry is kept (`library: { type: 'module' }`), as an app using all of it
 * would, and `sideEffects: false` turns off webpack's lazy barrels. Those skip building a
 * `sideEffects: false` module's re-export targets that nothing imports, so a `node:` import there
 * would pass. Next.js runs its own bundled webpack, which has no lazy barrels, builds those
 * modules, and fails. webpack has no switch for lazy barrels alone: they key off the flag only
 * the `sideEffects` optimization sets. Nothing is written. Only errors count: a warning, such as an unresolved import inside `try` without
 * the `node:` scheme, does not fail a webpack app's build. Covers webpack only: Turbopack accepts
 * both `node:` shapes.
 *
 * @param {string} entryFile - absolute path of the built file (an `exports` `import` or
 *   `require` target); webpack resolves each import from its importer's directory
 * @param {object} [opts]
 * @param {RegExp[]} [opts.external] - modules a browser app supplies itself (optional peers)
 * @returns {Promise<string[]>} the build's error messages
 */
async function webpackBuildErrors(entryFile, { external = [] } = {}) {
  const webpack = require('webpack')
  const compiler = webpack({
    mode: 'production',
    target: 'web',
    entry: entryFile,
    externals: external,
    output: { library: { type: 'module' } },
    optimization: { minimize: false, sideEffects: false },
  })
  compiler.hooks.shouldEmit.tap('browser-bundle-check', () => false)
  try {
    const stats = await promisify(compiler.run.bind(compiler))()
    return stats.toJson({ all: false, errors: true }).errors.map((e) => e.message)
  } finally {
    // A close error is dropped so it cannot replace the build's result.
    await new Promise((resolve) => compiler.close(resolve))
  }
}

// esbuild keeps a service process alive between builds; a test file stops it in `afterAll`.
module.exports = {
  nodeOnlyImportsInBrowserBundle,
  viteBuildErrors,
  webpackBuildErrors,
  BROWSER_FALSE_FIXTURES,
  NODE_SCHEME_FIXTURES,
  stopBundler: () => esbuild.stop(),
}
