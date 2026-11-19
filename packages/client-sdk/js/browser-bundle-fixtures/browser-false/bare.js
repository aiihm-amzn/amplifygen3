// A named import from a dependency this package's `browser` field maps to `false` (the shape of
// `@aws-crypto/sha256-universal`'s `@aws-sdk/hash-node` import). browser-bundle-check.cjs
// `viteBuildErrors` must reject it; the dependency need not be installed.
import { Hash } from 'node-only-dep'

export const makeHash = () => new Hash()
