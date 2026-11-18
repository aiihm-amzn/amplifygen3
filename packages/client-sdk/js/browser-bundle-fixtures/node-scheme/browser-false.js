// A `node:` builtin this package's `browser` field maps to `false`. esbuild and Vite honour the
// mapping; webpack rejects the `node:` scheme before the mapping applies.
// browser-bundle-check.cjs `webpackBuildErrors` must reject it.
import * as zlib from 'node:zlib'

export const gzip = () => zlib.gzipSync
