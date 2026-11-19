import { assert } from 'console'
import { afterAll } from 'vitest'
import { beforeAll } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import { BackendClient } from '../src/index'
import { createClient } from '../src/index'
// These tests run against the fixture backend, which is still a local Supabase CLI
// stack rather than a real backend, because the backend has no local fixture stack for these inherited suites.
// They verify the client still speaks PostgREST, not that it works against the backend.
// Bring the fixture up with: pnpm --filter @aws-amplifygen3/backend-client-js run test:fixture:setup
// The URL is the fixture CLI's local default. The key is read from the environment:
// export the BACKEND_PUBLISHABLE_KEY that test:fixture:setup prints.
const BACKEND_URL = 'http://127.0.0.1:54321'
const PUBLISHABLE_KEY = process.env.BACKEND_PUBLISHABLE_KEY
if (!PUBLISHABLE_KEY) {
  throw new Error('BACKEND_PUBLISHABLE_KEY is not set; export the key printed by test:fixture:setup')
}

const backend = createClient(BACKEND_URL, PUBLISHABLE_KEY)

describe('Supabase Integration Tests', () => {
  test('should connect to Supabase instance', async () => {
    expect(backend).toBeDefined()
    expect(backend).toBeInstanceOf(BackendClient)
  })

  describe('PostgREST', () => {
    test('should connect to PostgREST API', async () => {
      const { data, error } = await backend.from('todos').select('*').limit(5)

      // The default schema includes a 'todos' table, but it might be empty
      expect(error).toBeNull()
      expect(Array.isArray(data)).toBe(true)
    })

    // Test creating and deleting data
    test('should create and delete a todo', async () => {
      // Create a new todo
      const { data: createdTodo, error: createError } = await backend
        .from('todos')
        .insert({ task: 'Integration Test Todo', is_complete: false })
        .select()
        .single()

      expect(createError).toBeNull()
      expect(createdTodo).toBeDefined()
      expect(createdTodo!.task).toBe('Integration Test Todo')
      expect(createdTodo!.is_complete).toBe(false)

      // Delete the created todo
      const { error: deleteError } = await backend.from('todos').delete().eq('id', createdTodo!.id)

      expect(deleteError).toBeNull()

      // Verify the todo was deleted
      const { data: fetchedTodo, error: fetchError } = await backend
        .from('todos')
        .select('*')
        .eq('id', createdTodo!.id)
        .single()

      expect(fetchError).not.toBeNull()
      expect(fetchedTodo).toBeNull()
    })
  })

  describe('PostgreSQL RLS', () => {
    let user1Email: string
    let user2Email: string
    let user1Id: string
    let user2Id: string
    let user1TodoId: string
    let user2TodoId: string

    beforeAll(async () => {
      // Create two test users
      user1Email = `user1-${Date.now()}@example.com`
      user2Email = `user2-${Date.now()}@example.com`
      const password = 'password123'

      const { data: user1Data } = await backend.auth.signUp.email({
        email: user1Email,
        password,
      })
      user1Id = user1Data.user!.id

      const { data: user2Data } = await backend.auth.signUp.email({
        email: user2Email,
        password,
      })
      user2Id = user2Data.user!.id

      // Create todos for both users
      await backend.auth.signIn.email({ email: user1Email, password })
      const { data: user1Todo } = await backend
        .from('todos')
        .insert({ task: 'User 1 Todo', is_complete: false, user_id: user1Id })
        .select()
        .single()
      user1TodoId = user1Todo!.id

      await backend.auth.signIn.email({ email: user2Email, password })
      const { data: user2Todo } = await backend
        .from('todos')
        .insert({ task: 'User 2 Todo', is_complete: false, user_id: user2Id })
        .select()
        .single()
      user2TodoId = user2Todo!.id
    })

    afterAll(async () => {
      await backend.auth.signOut()
    })

    test('should allow anonymous access via RLS policies', async () => {
      await backend.auth.signOut()

      const { data, error } = await backend.from('todos').select('*').limit(5)

      expect(error).toBeNull()
      expect(Array.isArray(data)).toBe(true)
    })

    test('should allow authenticated user to access their own data', async () => {
      await backend.auth.signIn.email({ email: user1Email, password: 'password123' })

      const { data, error } = await backend
        .from('todos')
        .select('*')
        .eq('id', user1TodoId)
        .single()

      expect(error).toBeNull()
      expect(data).toBeDefined()
      expect(data!.task).toBe('User 1 Todo')
    })

    test('should prevent access to other users data', async () => {
      await backend.auth.signIn.email({ email: user1Email, password: 'password123' })

      const { data, error } = await backend
        .from('todos')
        .select('*')
        .eq('id', user2TodoId)
        .single()

      expect(error).not.toBeNull()
      expect(data).toBeNull()
    })

    test('should allow authenticated user to create their own data', async () => {
      await backend.auth.signIn.email({ email: user1Email, password: 'password123' })

      const { data, error } = await backend
        .from('todos')
        .insert({ task: 'New User 1 Todo', is_complete: false, user_id: user1Id })
        .select()
        .single()

      expect(error).toBeNull()
      expect(data).toBeDefined()
      expect(data!.task).toBe('New User 1 Todo')
    })

    test('should allow authenticated user to update their own data', async () => {
      await backend.auth.signIn.email({ email: user1Email, password: 'password123' })

      const { data, error } = await backend
        .from('todos')
        .update({ task: 'Updated User 1 Todo' })
        .eq('id', user1TodoId)
        .select()
        .single()

      expect(error).toBeNull()
      expect(data).toBeDefined()
      expect(data!.task).toBe('Updated User 1 Todo')
    })
  })

  describe('Authentication', () => {
    afterAll(async () => {
      // Clean up by signing out the user
      await backend.auth.signOut()
    })

    test('should sign up a user', async () => {
      const email = `test-${Date.now()}@example.com`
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
      const email = `test-${Date.now()}@example.com`
      const password = 'password123'

      await backend.auth.signUp.email({ email, password })
      const { data, error } = await backend.auth.signIn.email({ email, password })

      expect(error).toBeNull()
      expect(data?.user).toBeDefined()
      expect(data?.user?.email).toBe(email)

      const { error: signOutError } = await backend.auth.signOut()

      expect(signOutError).toBeNull()
    })

    test('should get current user', async () => {
      const email = `test-${Date.now()}@example.com`
      const password = 'password123'

      await backend.auth.signUp.email({ email, password })
      await backend.auth.signIn.email({ email, password })

      const { data, error } = await backend.auth.refetch()

      expect(error).toBeNull()
      expect(data?.user).toBeDefined()
      expect(data?.user?.email).toBe(email)
    })

    test('should handle invalid credentials', async () => {
      const email = `test-${Date.now()}@example.com`
      const password = 'password123'

      await backend.auth.signUp.email({ email, password })

      const { data, error } = await backend.auth.signIn.email({
        email,
        password: 'wrongpassword',
      })

      expect(error).not.toBeNull()
      expect(data.user).toBeNull()
    })

    test('should handle non-existent user', async () => {
      const email = `nonexistent-${Date.now()}@example.com`
      const password = 'password123'

      const { data, error } = await backend.auth.signIn.email({
        email,
        password,
      })

      expect(error).not.toBeNull()
      expect(data.user).toBeNull()
    })
  })
})

describe('PostgREST Timeout Configuration', () => {
  test('should accept timeout option through client configuration', () => {
    const client = createClient(BACKEND_URL, PUBLISHABLE_KEY, {
      db: { timeout: 5000 },
    })
    expect(client).toBeDefined()
    expect((client as any).rest).toBeDefined()
  })

  test('should work without timeout option', () => {
    const client = createClient(BACKEND_URL, PUBLISHABLE_KEY, {
      db: { schema: 'public' },
    })
    expect(client).toBeDefined()
    expect((client as any).rest).toBeDefined()
  })

  test('should allow timeout with other db options', () => {
    const client = createClient(BACKEND_URL, PUBLISHABLE_KEY, {
      db: {
        schema: 'public',
        timeout: 10000,
      },
    })
    expect(client).toBeDefined()
    expect((client as any).rest).toBeDefined()
  })
})
