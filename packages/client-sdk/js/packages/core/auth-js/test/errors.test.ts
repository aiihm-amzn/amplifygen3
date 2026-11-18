import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import { AuthApiError } from '../src/lib/errors'
import { AuthError } from '../src/lib/errors'
import { AuthInvalidCredentialsError } from '../src/lib/errors'
import { AuthInvalidJwtError } from '../src/lib/errors'
import { AuthRetryableFetchError } from '../src/lib/errors'
import { AuthSessionMissingError } from '../src/lib/errors'
import { AuthUnknownError } from '../src/lib/errors'
import { AuthWeakPasswordError } from '../src/lib/errors'

describe('AuthError serialization', () => {
  test('AuthError serializes message with JSON.stringify', () => {
    const err = new AuthError('something went wrong', 500, 'unexpected')
    const serialized = JSON.parse(JSON.stringify(err))
    expect(serialized.message).toBe('something went wrong')
    expect(serialized.name).toBe('AuthError')
    expect(serialized.status).toBe(500)
    expect(serialized.code).toBe('unexpected')
  })

  test('AuthApiError serializes message with JSON.stringify', () => {
    const err = new AuthApiError('Invalid credentials', 400, 'invalid_credentials')
    const serialized = JSON.parse(JSON.stringify(err))
    expect(serialized.message).toBe('Invalid credentials')
    expect(serialized.name).toBe('AuthApiError')
    expect(serialized.status).toBe(400)
    expect(serialized.code).toBe('invalid_credentials')
  })

  test('AuthUnknownError serializes message with JSON.stringify', () => {
    const err = new AuthUnknownError('Auth failed', new Error('original'))
    const serialized = JSON.parse(JSON.stringify(err))
    expect(serialized.message).toBe('Auth failed')
    expect(serialized.name).toBe('AuthUnknownError')
    expect(serialized).not.toHaveProperty('originalError')
  })

  test('AuthSessionMissingError serializes message with JSON.stringify', () => {
    const err = new AuthSessionMissingError()
    const serialized = JSON.parse(JSON.stringify(err))
    expect(serialized.message).toBe('Auth session missing!')
    expect(serialized.name).toBe('AuthSessionMissingError')
    expect(serialized.status).toBe(400)
  })

  test('AuthInvalidCredentialsError serializes message with JSON.stringify', () => {
    const err = new AuthInvalidCredentialsError('Email or password is incorrect')
    const serialized = JSON.parse(JSON.stringify(err))
    expect(serialized.message).toBe('Email or password is incorrect')
    expect(serialized.name).toBe('AuthInvalidCredentialsError')
    expect(serialized.status).toBe(400)
  })

  test('AuthRetryableFetchError serializes message with JSON.stringify', () => {
    const err = new AuthRetryableFetchError('Service unavailable', 503)
    const serialized = JSON.parse(JSON.stringify(err))
    expect(serialized.message).toBe('Service unavailable')
    expect(serialized.name).toBe('AuthRetryableFetchError')
    expect(serialized.status).toBe(503)
  })

  test('AuthWeakPasswordError serializes message and reasons with JSON.stringify', () => {
    const err = new AuthWeakPasswordError('Password too short', 422, ['length', 'characters'])
    const serialized = JSON.parse(JSON.stringify(err))
    expect(serialized.message).toBe('Password too short')
    expect(serialized.name).toBe('AuthWeakPasswordError')
    expect(serialized.status).toBe(422)
    expect(serialized.code).toBe('weak_password')
    expect(serialized.reasons).toEqual(['length', 'characters'])
  })

  test('AuthInvalidJwtError serializes message with JSON.stringify', () => {
    const err = new AuthInvalidJwtError('Token expired')
    const serialized = JSON.parse(JSON.stringify(err))
    expect(serialized.message).toBe('Token expired')
    expect(serialized.name).toBe('AuthInvalidJwtError')
    expect(serialized.status).toBe(400)
    expect(serialized.code).toBe('invalid_jwt')
  })
})
