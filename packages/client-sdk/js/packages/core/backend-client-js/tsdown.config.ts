import { dirname } from 'path'
import { join } from 'path'
import { defineConfig } from 'tsdown'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export default defineConfig([
  // CJS and ESM builds - keep the @aws-amplifygen3/* siblings external
  {
    entry: ['src/index.ts', 'src/cors.ts'],
    format: ['cjs', 'esm'],
    dts: true,
    sourcemap: true,
    clean: true,
    outDir: 'dist',
    // CRITICAL: Keep the sibling packages external - not bundled
    external: ['@aws-amplifygen3/auth-js', '@aws-amplifygen3/postgrest-js'],
    fixedExtension: true,
    hash: false,
    target: 'es2017',
  },
  // IIFE build for CDN (jsdelivr/unpkg) - bundles EVERYTHING
  {
    entry: { amplifygen3: 'src/index.ts' },
    format: ['iife'],
    globalName: 'amplifygen3',
    outDir: 'dist/umd',
    // Bundle all dependencies, including the @aws-amplifygen3/* siblings
    noExternal: [/.*/],
    minify: true,
    platform: 'browser',
    // An IIFE cannot code-split, so the Node-only credential providers behind the SDK's dynamic
    // imports would be inlined, leaving their Node builtins as undefined globals that throw on load.
    alias: {
      '@aws-sdk/credential-providers': join(__dirname, 'src/lib/credential-providers.browser.ts'),
    },
    inputOptions: {
      // An unresolved import in this bundle becomes a free global that throws on load; fail the
      // build instead of warning.
      onLog(level, log, defaultHandler) {
        if (log.code === 'UNRESOLVED_IMPORT' || log.code === 'MISSING_GLOBAL_NAME') {
          defaultHandler('error', log)
          return
        }
        defaultHandler(level, log)
      },
    },
    // Emit dist/umd/amplifygen3.js rather than tsdown's default amplifygen3.iife.js.
    onSuccess: async () => {
      const { rename, access } = await import('fs/promises')
      const { constants } = await import('fs')
      const sourceFile = join(__dirname, 'dist/umd/amplifygen3.iife.js')
      const destFile = join(__dirname, 'dist/umd/amplifygen3.js')

      try {
        // Check if source file exists before renaming
        await access(sourceFile, constants.F_OK)
        await rename(sourceFile, destFile)
      } catch (err: any) {
        // Ignore ENOENT errors (file already renamed by parallel build)
        if (err?.code !== 'ENOENT') {
          throw err
        }
      }
    },
  },
])
