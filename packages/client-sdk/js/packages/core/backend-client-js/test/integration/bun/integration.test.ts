import { test, expect } from 'bun:test'
import { createClient } from '@aws-amplifygen3/backend-client-js'

// The URL is the fixture CLI's local default; the key is the BACKEND_PUBLISHABLE_KEY
// that test:fixture:setup prints.
const BACKEND_URL = 'http://127.0.0.1:54321'
const PUBLISHABLE_KEY = process.env.BACKEND_PUBLISHABLE_KEY
if (!PUBLISHABLE_KEY) {
  throw new Error('BACKEND_PUBLISHABLE_KEY is not set; export the key printed by test:fixture:setup')
}

const backend = createClient(BACKEND_URL, PUBLISHABLE_KEY)

test('should sign up a user', async () => {
  await backend.auth.signOut()
  const email = `bun-auth-${Date.now()}@example.com`
  const password = 'password123'

  const { data, error } = await backend.auth.signUp.email({
    email,
    password,
  })

  expect(error).toBeNull()
  expect(data?.user).toBeDefined()
  expect(data?.user?.email).toBe(email)
})

test('should sign in and out successfully', async () => {
  await backend.auth.signOut()
  const email = `bun-signin-${Date.now()}@example.com`
  const password = 'password123'

  await backend.auth.signUp.email({ email, password })

  const { data, error } = await backend.auth.signIn.email({
    email,
    password,
  })

  expect(error).toBeNull()
  expect(data?.user).toBeDefined()
  expect(data?.user?.email).toBe(email)

  const { error: signOutError } = await backend.auth.signOut()

  expect(signOutError).toBeNull()
})

test('should get current user', async () => {
  await backend.auth.signOut()
  const email = `bun-getuser-${Date.now()}@example.com`
  const password = 'password123'

  await backend.auth.signUp.email({ email, password })
  await backend.auth.signIn.email({ email, password })

  const { data, error } = await backend.auth.refetch()

  expect(error).toBeNull()
  expect(data?.user).toBeDefined()
  expect(data?.user?.email).toBe(email)
})

test('should handle invalid credentials', async () => {
  await backend.auth.signOut()
  const email = `bun-invalid-${Date.now()}@example.com`
  const password = 'password123'

  await backend.auth.signUp.email({ email, password })

  const { data, error } = await backend.auth.signIn.email({
    email,
    password: 'wrongpassword',
  })

  expect(error).not.toBeNull()
  expect(data.user).toBeNull()
})
