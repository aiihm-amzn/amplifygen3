// A `node:` builtin loaded inside a `try` block: an optional Node-only path, the shape the auth-js
// Node credential chain uses for its package import. esbuild does not report an import it cannot
// resolve inside `try`, and Vite stubs the builtin, so both pass it; webpack rejects any `node:`
// import in a browser build. browser-bundle-check.cjs `webpackBuildErrors` must reject it.
export async function nodeCreateHash() {
  try {
    const { createHash } = await import('node:crypto')
    return createHash
  } catch {
    return undefined
  }
}
