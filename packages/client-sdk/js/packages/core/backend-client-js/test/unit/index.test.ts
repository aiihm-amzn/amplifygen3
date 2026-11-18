import { afterEach } from 'vitest'
import { beforeEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { type MockedClass } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import BackendClient from '../../src/BackendClient'
import { createClient } from '../../src/index'

// Mock the BackendClient constructor
vi.mock('../../src/BackendClient')

describe('index module', () => {
  const originalProcess = global.process
  const originalConsole = global.console
  const originalWindow = global.window

  beforeEach(() => {
    vi.clearAllMocks()
    // Reset globals
    delete (global as any).process
    delete (global as any).window
    global.console = { ...originalConsole, warn: vi.fn() }
  })

  afterEach(() => {
    // Restore globals
    if (originalProcess) global.process = originalProcess
    if (originalWindow) global.window = originalWindow
    global.console = originalConsole
  })

  describe('createClient', () => {
    test('should create a new BackendClient instance', async () => {
      const mockSupabaseClient = BackendClient as MockedClass<typeof BackendClient>
      mockSupabaseClient.mockImplementation(function () {
        return {}
      } as any)

      const backendUrl = 'https://test.supabase.co'
      const publishableKey = 'test-key'
      const options = { auth: { crossTabSync: false } }

      const client = createClient(backendUrl, publishableKey, options)

      expect(mockSupabaseClient).toHaveBeenCalledWith(backendUrl, publishableKey, options)
      expect(client).toBeDefined()
    })

    test('should create client without options', async () => {
      const mockSupabaseClient = BackendClient as MockedClass<typeof BackendClient>
      mockSupabaseClient.mockImplementation(function () {
        return {}
      } as any)

      const backendUrl = 'https://test.supabase.co'
      const publishableKey = 'test-key'

      const client = createClient(backendUrl, publishableKey)

      expect(mockSupabaseClient).toHaveBeenCalledWith(backendUrl, publishableKey, undefined)
      expect(client).toBeDefined()
    })

    test('should work with generic types', async () => {
      const mockSupabaseClient = BackendClient as MockedClass<typeof BackendClient>
      mockSupabaseClient.mockImplementation(function () {
        return {}
      } as any)

      interface TestDatabase {
        public: {
          Tables: {
            users: {
              Row: { id: number; name: string }
              Insert: { name: string }
              Update: { name?: string }
            }
          }
        }
      }

      const backendUrl = 'https://test.supabase.co'
      const publishableKey = 'test-key'

      const client = createClient<TestDatabase>(backendUrl, publishableKey)

      expect(mockSupabaseClient).toHaveBeenCalledWith(backendUrl, publishableKey, undefined)
      expect(client).toBeDefined()
    })
  })

  describe('deprecation warnings', () => {
    test('should show warning for Node.js 18', async () => {
      global.process = { version: 'v18.17.0' } as any

      // Re-import to trigger the deprecation check
      vi.resetModules()
      await import('../../src/index')

      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('Node.js 20 and below are deprecated')
      )
    })

    test('should show warning for Node.js 20', async () => {
      global.process = { version: 'v20.0.0' } as any

      // Re-import to trigger the deprecation check
      vi.resetModules()
      await import('../../src/index')

      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('Node.js 20 and below are deprecated')
      )
    })

    test('should not show warning in browser environment', async () => {
      global.window = {} as any
      // The module loader needs `process`; the check tests `window` first, so this is still the browser path.
      global.process = originalProcess

      // Re-import to trigger the deprecation check
      vi.resetModules()
      await import('../../src/index')

      expect(console.warn).not.toHaveBeenCalled()
    })
  })
})
