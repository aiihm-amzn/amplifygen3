// A named import from a file this package's `browser` field maps to `false`.
// browser-bundle-check.cjs `viteBuildErrors` must reject it.
import { Hash } from './node-only.js'

export const makeHash = () => new Hash()
