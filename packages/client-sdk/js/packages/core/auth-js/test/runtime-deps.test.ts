/**
 * Build-time guard: every package the built output loads at runtime is a declared
 * `dependency`, so `npm install @aws-amplifygen3/backend-client-js` alone is enough.
 *
 * An optional peer is not enough, even behind a dynamic `import()`: bundlers (Next.js,
 * webpack, Vite) resolve a literal `import('pkg')` at build time and fail the app's build
 * with "Module not found" when it is not installed. The SigV4 stack shipped that way once,
 * breaking `next build` for every app that used `createServerAdmin` or
 * `awsCredentialsProvider`. `react` is the one allowed optional peer: only the `react`
 * entry loads it, and a caller importing that entry already has React.
 */
import { readdirSync } from 'fs'
import { readFileSync } from 'fs'
import { builtinModules } from 'module'
import { join } from 'path'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { it } from 'vitest'

const PKG_ROOT = join(__dirname, '..')
const DIST = join(PKG_ROOT, 'dist')
const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'))

const OPTIONAL_PEERS_BY_ENTRY: Record<string, string[]> = { react: ['react'] }

// `require("x")`, `import("x")`, `from "x"`, `import "x"` -- in code, not comments: the
// built files keep TSDoc `@example` imports (e.g. `next/headers`), so strip comments first.
const SPECIFIER = /(?:\brequire\(\s*|\bimport\(\s*|\bfrom\s*|\bimport\s+)["']([^"']+)["']/g
const COMMENT = /\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm

function packageName(specifier: string): string {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

function externalPackages(file: string): string[] {
  const code = readFileSync(join(DIST, file), 'utf8').replace(COMMENT, '$1')
  const names = [...code.matchAll(SPECIFIER)]
    .map((m) => m[1])
    .filter((s) => !s.startsWith('.') && !s.startsWith('node:') && !builtinModules.includes(s))
    .map(packageName)
  return [...new Set(names)].sort()
}

const builtJs = readdirSync(DIST).filter((f) => /\.(cjs|mjs)$/.test(f))

describe('runtime dependencies', () => {
  it('finds the SigV4 stack in the build (the scan works)', () => {
    const all = builtJs.flatMap(externalPackages)
    expect(all).toEqual(expect.arrayContaining(['@smithy/signature-v4', '@smithy/core']))
  })

  it.each(builtJs)('%s loads only declared dependencies', (file) => {
    const entry = file.replace(/\.(cjs|mjs)$/, '')
    const allowed = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...(OPTIONAL_PEERS_BY_ENTRY[entry] ?? []),
    ])
    expect(externalPackages(file).filter((name) => !allowed.has(name))).toEqual([])
  })
})
