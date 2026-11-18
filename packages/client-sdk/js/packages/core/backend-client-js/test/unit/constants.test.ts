import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach } from 'vitest'
import { beforeEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import { DEFAULT_AUTH_OPTIONS } from '../../src/lib/constants'
import { DEFAULT_DB_OPTIONS } from '../../src/lib/constants'
import { DEFAULT_GLOBAL_OPTIONS } from '../../src/lib/constants'
import { DEFAULT_HEADERS } from '../../src/lib/constants'
import { version } from '../../src/lib/version'

describe('constants', () => {
  const originalEnv = process.env
  const originalWindow = global.window
  const originalDocument = global.document
  const originalNavigator = global.navigator
  const originalDeno = (global as any).Deno

  beforeEach(() => {
    vi.resetModules()
    // Reset globals
    delete (global as any).window
    delete (global as any).document
    delete (global as any).navigator
    delete (global as any).Deno
  })

  afterEach(() => {
    // Restore globals
    if (originalWindow) global.window = originalWindow
    if (originalDocument) global.document = originalDocument
    if (originalNavigator) global.navigator = originalNavigator
    if (originalDeno) (global as any).Deno = originalDeno
  })

  test('DEFAULT_HEADERS should contain X-Client-Info', async () => {
    expect(DEFAULT_HEADERS).toHaveProperty('X-Client-Info')
    expect(DEFAULT_HEADERS['X-Client-Info']).toMatch(/^backend-client-js\/.*; runtime=.*$/)
  })

  test('DEFAULT_GLOBAL_OPTIONS should contain headers', async () => {
    expect(DEFAULT_GLOBAL_OPTIONS).toHaveProperty('headers')
    expect(DEFAULT_GLOBAL_OPTIONS.headers).toBe(DEFAULT_HEADERS)
  })

  test('DEFAULT_DB_OPTIONS should have schema set to public', async () => {
    expect(DEFAULT_DB_OPTIONS).toHaveProperty('schema')
    expect(DEFAULT_DB_OPTIONS.schema).toBe('public')
  })

  test('DEFAULT_AUTH_OPTIONS has no persistence options', async () => {
    // The JWT is held in memory only: it is re-minted from the cookie on demand, so
    // persisting it to localStorage would add XSS exposure with no benefit.
    expect(DEFAULT_AUTH_OPTIONS).not.toHaveProperty('persistSession')
    expect(DEFAULT_AUTH_OPTIONS).not.toHaveProperty('storage')
  })

  test('DEFAULT_AUTH_OPTIONS omits refresh/redirect options the backend has no analogue for', async () => {
    // BetterAuth has no refresh grant to schedule and no redirect flow to detect a
    // session from, so these must not reappear as defaults.
    expect(DEFAULT_AUTH_OPTIONS).not.toHaveProperty('autoRefreshToken')
    expect(DEFAULT_AUTH_OPTIONS).not.toHaveProperty('detectSessionInUrl')
    expect(DEFAULT_AUTH_OPTIONS).not.toHaveProperty('flowType')
  })

  describe('JS_ENV detection', () => {
    test('should detect Deno environment', async () => {
      ;(global as any).Deno = { version: { deno: '1.37.0' } }

      // Re-import to trigger the detection logic
      vi.resetModules()
      const { DEFAULT_HEADERS: newHeaders } = await import('../../src/lib/constants')

      expect(newHeaders['X-Client-Info']).toContain('runtime=deno')
      expect(newHeaders['X-Client-Info']).toContain('runtime-version=1.37.0')
    })

    test('should detect Deno environment without version', async () => {
      ;(global as any).Deno = {}

      // Re-import to trigger the detection logic
      vi.resetModules()
      const { DEFAULT_HEADERS: newHeaders } = await import('../../src/lib/constants')

      expect(newHeaders['X-Client-Info']).toContain('runtime=deno')
      expect(newHeaders['X-Client-Info']).not.toContain('runtime-version=')
    })

    test('should detect web environment', async () => {
      global.document = {} as any

      // Re-import to trigger the detection logic
      vi.resetModules()
      const { DEFAULT_HEADERS: newHeaders } = await import('../../src/lib/constants')

      expect(newHeaders['X-Client-Info']).toContain('runtime=web')
      expect(newHeaders['X-Client-Info']).not.toContain('runtime-version=')
    })

    test('should detect React Native environment', async () => {
      global.navigator = { product: 'ReactNative' } as any

      // Re-import to trigger the detection logic
      vi.resetModules()
      const { DEFAULT_HEADERS: newHeaders } = await import('../../src/lib/constants')

      expect(newHeaders['X-Client-Info']).toContain('runtime=react-native')
      expect(newHeaders['X-Client-Info']).not.toContain('runtime-version=')
    })

    test('should default to node environment with process version', async () => {
      // No globals set - falls through to node branch

      // Re-import to trigger the detection logic
      vi.resetModules()
      const { DEFAULT_HEADERS: newHeaders } = await import('../../src/lib/constants')

      expect(newHeaders['X-Client-Info']).toContain('runtime=node')
      expect(newHeaders['X-Client-Info']).toMatch(/runtime-version=\d+\.\d+\.\d+/)
    })

    test('should avoid static process.version access for Edge runtimes', async () => {
      const source = readFileSync(join(__dirname, '../../src/lib/constants.ts'), 'utf8')

      expect(source).not.toContain('process.version')
    })
  })
})
