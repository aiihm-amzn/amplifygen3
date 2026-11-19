/**
 * Compile-time contract for the client's schema typing. `test:unit` typechecks this file
 * (`tsc -p tsconfig.test.json`) before vitest runs it, so a regression fails the build even
 * though the assertions are no-ops at run time.
 */
import { describe } from 'vitest'
import { expectTypeOf } from 'vitest'
import { it } from 'vitest'

import type { BackendClient } from '../../src/index'
import { createClient } from '../../src/index'
import { createClientFromEnv } from '../../src/index'

type Database = {
  public: {
    Tables: {
      bookmarks: {
        Row: { id: number; title: string }
        Insert: { id?: number; title: string }
        Update: { id?: number; title?: string }
        Relationships: []
      }
    }
    Views: {}
    Functions: {
      search_bookmarks: {
        Args: { q: string; lim?: number }
        Returns: { id: number; title: string }[]
      }
    }
    Enums: {}
    CompositeTypes: {}
  }
}

const args: Record<string, unknown> = { q: 'x' }

// Type-only: these are never called.
function untypedClientCalls(backend: BackendClient) {
  return {
    rpc: backend.rpc('search', args),
    rpcLiteral: backend.rpc('search', { q: 1 }),
    rpcNoArgs: backend.rpc('now'),
    rows: backend.from('bookmarks').select('*'),
  }
}

describe('client schema typing', () => {
  it('a client typed through ReturnType of a factory is untyped, not never', () => {
    // ReturnType of a generic function fills an unconstrained type parameter with `unknown`.
    // The factories' last overload is non-generic so this stays the untyped client.
    type FromEnv = ReturnType<typeof createClientFromEnv>
    type FromUrl = ReturnType<typeof createClient>
    expectTypeOf<FromEnv>().toEqualTypeOf<BackendClient>()
    expectTypeOf<FromUrl>().toEqualTypeOf<BackendClient>()

    const viaHelper = (backend: FromEnv) => ({
      rpc: backend.rpc('search', args),
      rows: backend.from('bookmarks').select('*'),
    })
    type Calls = ReturnType<typeof viaHelper>
    expectTypeOf<Awaited<Calls['rpc']>['data']>().toBeAny()
    expectTypeOf<Awaited<Calls['rows']>['data']>().toEqualTypeOf<any[] | null>()
  })

  it('an untyped client accepts any args object and returns untyped rows', () => {
    type Calls = ReturnType<typeof untypedClientCalls>
    expectTypeOf<Awaited<Calls['rpc']>['data']>().toBeAny()
    expectTypeOf<Awaited<Calls['rows']>['data']>().toEqualTypeOf<any[] | null>()
  })

  it('a Database-typed client checks rpc args and types the result', () => {
    const typed = (backend: BackendClient<Database>) => ({
      ok: backend.rpc('search_bookmarks', { q: 'x' }),
      rows: backend.from('bookmarks').select('*'),
      // @ts-expect-error q must be a string
      wrongArg: backend.rpc('search_bookmarks', { q: 1 }),
      // @ts-expect-error not a function in the schema
      unknownFn: backend.rpc('nope', {}),
    })
    type Calls = ReturnType<typeof typed>
    expectTypeOf<Awaited<Calls['ok']>['data']>().toEqualTypeOf<
      { id: number; title: string }[] | null
    >()
    expectTypeOf<Awaited<Calls['rows']>['data']>().toEqualTypeOf<
      { id: number; title: string }[] | null
    >()
  })

  it('a service client takes its options second, and only with awsCredentialsProvider', () => {
    const awsCredentialsProvider = async () => ({ accessKeyId: 'ak', secretAccessKey: 'sk' })
    // Type-only: never called.
    const build = () => ({
      service: createClient('https://backend.example.com', { awsCredentialsProvider }),
      typed: createClient<Database>('https://backend.example.com', { awsCredentialsProvider }),
      // @ts-expect-error a keyless client must sign: awsCredentialsProvider is required
      unsigned: createClient('https://backend.example.com', { db: { schema: 'public' } }),
      // @ts-expect-error a keyless client is SigV4 only; a user JWT needs the publishable key
      bearer: createClient('https://backend.example.com', {
        awsCredentialsProvider,
        webTokenProvider: () => 'jwt',
      }),
    })
    type Clients = ReturnType<typeof build>
    expectTypeOf<Clients['service']>().toEqualTypeOf<BackendClient>()
    expectTypeOf<Clients['typed']>().toEqualTypeOf<BackendClient<Database>>()
  })

  it('a factory called with a Database type returns the typed client', () => {
    type Typed = ReturnType<typeof createClientFromEnv<Database>>
    expectTypeOf<Typed>().toEqualTypeOf<BackendClient<Database>>()
    expectTypeOf(createClient<Database>).returns.toEqualTypeOf<BackendClient<Database>>()
  })
})
