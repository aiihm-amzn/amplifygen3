import 'node:buffer'
import { assertEquals, assertExists } from 'https://deno.land/std@0.220.1/assert/mod.ts'
import { createClient, BackendClient } from '@aws-amplifygen3/backend-client-js'

// These tests run against the fixture backend, which is still a local Supabase CLI
// stack rather than a real backend, because the backend has no local fixture stack for these inherited suites. Bring it up with:
//   pnpm --filter @aws-amplifygen3/backend-client-js run test:fixture:setup

// TODO: Remove sanitizeOps and sanitizeResources once the issue is fixed
Deno.test(
  'Supabase Integration Tests',
  { sanitizeOps: false, sanitizeResources: false },
  async (t) => {
    // The URL is the fixture CLI's local default; the key is the BACKEND_PUBLISHABLE_KEY
    // that test:fixture:setup prints.
    const BACKEND_URL = 'http://127.0.0.1:54321'
    const PUBLISHABLE_KEY = Deno.env.get('BACKEND_PUBLISHABLE_KEY')
    if (!PUBLISHABLE_KEY) {
      throw new Error('BACKEND_PUBLISHABLE_KEY is not set; export the key printed by test:fixture:setup')
    }

    const backend = createClient(BACKEND_URL, PUBLISHABLE_KEY)

    // Cleanup function to be called after all tests
    const cleanup = async () => {
      await backend.auth.signOut()
      // Give some time for cleanup to complete
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }

    try {
      await t.step('should connect to Supabase instance', () => {
        assertExists(backend)
        assertEquals(backend instanceof BackendClient, true)
      })

      await t.step('PostgREST - should query data from public schema', async () => {
        const { data, error } = await backend.from('todos').select('*').limit(5)

        // The default schema includes a 'todos' table, but it might be empty
        assertEquals(error, null)
        assertEquals(Array.isArray(data), true)
      })

      await t.step('PostgREST - should create and delete a todo', async () => {
        // Create a new todo
        const { data: createdTodo, error: createError } = await backend
          .from('todos')
          .insert({ task: 'Integration Test Todo', is_complete: false })
          .select()
          .single()

        assertEquals(createError, null)
        assertExists(createdTodo)
        assertEquals(createdTodo!.task, 'Integration Test Todo')
        assertEquals(createdTodo!.is_complete, false)

        // Delete the created todo
        const { error: deleteError } = await backend
          .from('todos')
          .delete()
          .eq('id', createdTodo!.id)

        assertEquals(deleteError, null)

        // Verify the todo was deleted
        const { data: fetchedTodo, error: fetchError } = await backend
          .from('todos')
          .select('*')
          .eq('id', createdTodo!.id)
          .single()

        assertExists(fetchError)
        assertEquals(fetchedTodo, null)
      })

      await t.step('Authentication - should sign up a user', async () => {
        const email = `test-${Date.now()}@example.com`
        const password = 'password123'

        const { data, error } = await backend.auth.signUp.email({
          email,
          password,
        })

        assertEquals(error, null)
        assertExists(data!.user)
        assertEquals(data?.user?.email, email)
      })

      await t.step('Authentication - should sign in and out successfully', async () => {
        const email = `deno-signout-${Date.now()}@example.com`
        const password = 'password123'

        await backend.auth.signUp.email({ email, password })
        const { data, error } = await backend.auth.signIn.email({ email, password })

        assertEquals(error, null)
        assertExists(data!.user)
        assertEquals(data?.user?.email, email)

        const { error: signOutError } = await backend.auth.signOut()

        assertEquals(signOutError, null)
      })

      await t.step('Authentication - should get current user', async () => {
        const email = `deno-getuser-${Date.now()}@example.com`
        const password = 'password123'

        await backend.auth.signUp.email({ email, password })
        await backend.auth.signIn.email({ email, password })

        const { data, error } = await backend.auth.refetch()

        assertEquals(error, null)
        assertExists(data!.user)
        assertEquals(data?.user?.email, email)
      })

      await t.step('Authentication - should handle invalid credentials', async () => {
        const email = `deno-invalid-${Date.now()}@example.com`
        const password = 'password123'

        await backend.auth.signUp.email({ email, password })

        const { data, error } = await backend.auth.signIn.email({
          email,
          password: 'wrongpassword',
        })

        assertExists(error)
        assertEquals(data.user, null)
      })

      await t.step('Authentication - should handle non-existent user', async () => {
        const email = `deno-nonexistent-${Date.now()}@example.com`
        const password = 'password123'

        const { data, error } = await backend.auth.signIn.email({
          email,
          password,
        })

        assertExists(error)
        assertEquals(data.user, null)
      })
    } finally {
      // Ensure cleanup runs even if tests fail
      await cleanup()
    }
  }
)
