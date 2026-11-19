// Imports one name from a `sideEffects: false` barrel that also re-exports try-import.js. A
// webpack that skips a barrel's unused re-export targets never reads that `node:` import, but
// Next.js's bundled webpack builds every module it reaches and rejects it.
// browser-bundle-check.cjs `webpackBuildErrors` must reject it.
import { sibling } from './barrel/index.js'

export const name = () => sibling
