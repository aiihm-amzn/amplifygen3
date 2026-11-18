import { afterAll } from 'vitest'
import { beforeEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { type MockedClass } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import BackendClient from '../../src/BackendClient'
import { createClientFromEnv } from '../../src/index'

vi.mock('../../src/BackendClient')

const MockBackendClient = BackendClient as MockedClass<typeof BackendClient>

describe('createClientFromEnv', () => {
  const originalEnv = process.env

  beforeEach(() => {
    vi.clearAllMocks()
    MockBackendClient.mockImplementation(function () {
      return {}
    } as any)
    process.env = { ...originalEnv }
    delete process.env.AMPLIFY_BACKEND_URL
    delete process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY
  })

  afterAll(() => {
    process.env = originalEnv
  })

  test('reads the URL and publishable key from AMPLIFY_BACKEND_URL / AMPLIFY_BACKEND_PUBLISHABLE_KEY', () => {
    process.env.AMPLIFY_BACKEND_URL = 'https://b-123.backend.example.com'
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = 'header.payload.signature'
    const options = { auth: { crossTabSync: false } }

    createClientFromEnv(options)

    expect(MockBackendClient).toHaveBeenCalledWith(
      'https://b-123.backend.example.com',
      'header.payload.signature',
      options
    )
  })

  test('trims surrounding whitespace from the values', () => {
    process.env.AMPLIFY_BACKEND_URL = '  https://b-123.backend.example.com\n'
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = ' key '

    createClientFromEnv()

    expect(MockBackendClient).toHaveBeenCalledWith(
      'https://b-123.backend.example.com',
      'key',
      undefined
    )
  })

  test.each([
    ['unset', undefined],
    ['blank', '   '],
  ])('throws naming AMPLIFY_BACKEND_URL when it is %s', (_label, value) => {
    if (value !== undefined) process.env.AMPLIFY_BACKEND_URL = value
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = 'key'

    expect(() => createClientFromEnv()).toThrow(
      'createClientFromEnv() requires the AMPLIFY_BACKEND_URL environment variable to be set.'
    )
    expect(MockBackendClient).not.toHaveBeenCalled()
  })

  test.each([
    ['unset', undefined],
    ['blank', ''],
  ])('throws naming AMPLIFY_BACKEND_PUBLISHABLE_KEY when it is %s', (_label, value) => {
    process.env.AMPLIFY_BACKEND_URL = 'https://b-123.backend.example.com'
    if (value !== undefined) process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = value

    expect(() => createClientFromEnv()).toThrow(
      'createClientFromEnv() requires the AMPLIFY_BACKEND_PUBLISHABLE_KEY environment variable to be set.'
    )
    expect(MockBackendClient).not.toHaveBeenCalled()
  })

  test('with awsCredentialsProvider the key variable is optional', () => {
    process.env.AMPLIFY_BACKEND_URL = 'https://b-123.backend.example.com'
    const options = {
      awsCredentialsProvider: async () => ({ accessKeyId: 'a', secretAccessKey: 's' }),
    }

    createClientFromEnv(options)

    expect(MockBackendClient).toHaveBeenCalledWith(
      'https://b-123.backend.example.com',
      undefined,
      options
    )
  })

  test('with awsCredentialsProvider a set key variable is still passed', () => {
    process.env.AMPLIFY_BACKEND_URL = 'https://b-123.backend.example.com'
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = 'key'
    const options = {
      awsCredentialsProvider: async () => ({ accessKeyId: 'a', secretAccessKey: 's' }),
    }

    createClientFromEnv(options)

    expect(MockBackendClient).toHaveBeenCalledWith(
      'https://b-123.backend.example.com',
      'key',
      options
    )
  })

  test('throws the same named error when process is unavailable (browser bundle)', () => {
    const originalProcess = global.process
    delete (global as any).process
    try {
      expect(() => createClientFromEnv()).toThrow(
        'requires the AMPLIFY_BACKEND_URL environment variable to be set.'
      )
    } finally {
      global.process = originalProcess
    }
  })
})
