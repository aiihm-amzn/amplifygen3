/**
 * @vitest-environment jsdom
 */
import { act } from '@testing-library/react'
import { cleanup } from '@testing-library/react'
import { render } from '@testing-library/react'
import { screen } from '@testing-library/react'
import { waitFor } from '@testing-library/react'
import React from 'react'
import { afterEach } from 'vitest'
import { describe } from 'vitest'
import { expect } from 'vitest'
import { type Mock } from 'vitest'
import { test } from 'vitest'

import { createAuthClient } from '../../src/react'
import { AUTH_URL } from '../helpers/mock-auth-server'
import { FUTURE_EXP } from '../helpers/mock-auth-server'
import { jsonResponse } from '../helpers/mock-auth-server'
import { makeJwt } from '../helpers/mock-auth-server'
import { mockAuthServer } from '../helpers/mock-auth-server'
import { withSetSession } from '../helpers/mock-auth-server'

// Testing Library's automatic unmount hooks a global afterEach, which Vitest does not define.
afterEach(cleanup)
// A sign-in leaves its session in the jar (token mode: the backend is on another host).
afterEach(() => localStorage.clear())

/** The jar a reload finds after a sign-in. */
function seedStoredSession() {
  localStorage.setItem(
    'backend-auth-token:session',
    JSON.stringify({ 'amplifygen3.session_token': { value: 't1.sig' } })
  )
}

function makeClient(fetchImpl: Mock) {
  return createAuthClient({
    baseURL: AUTH_URL,
    fetch: fetchImpl as unknown as typeof fetch,
    // Drive the fetch explicitly from the test rather than the mount-time timer.
    fetchOnInit: false,
  })
}

describe('useSession (React)', () => {
  test('initial render is { data: null, isPending: true }', () => {
    const client = makeClient(mockAuthServer({}))

    function Probe() {
      const { data, isPending } = client.useSession()
      return (
        <div data-testid="out">{isPending ? 'pending' : data ? data.user.email : 'signed-out'}</div>
      )
    }

    render(<Probe />)
    expect(screen.getByTestId('out').textContent).toBe('pending')
  })

  test('the first render on a reload with a stored session is likely signed in', () => {
    seedStoredSession()
    const client = makeClient(mockAuthServer({}))

    function Probe() {
      const { isPending, likelySignedIn } = client.useSession()
      return <div data-testid="out">{`${isPending}:${likelySignedIn}`}</div>
    }

    render(<Probe />)
    expect(screen.getByTestId('out').textContent).toBe('true:true')
  })

  test('re-renders with the session after sign-in', async () => {
    const token = makeJwt({ sub: 'u1', email: 'a@example.com', exp: FUTURE_EXP })
    const client = makeClient(
      mockAuthServer({
        '/sign-in/email': () => withSetSession({}, 'amplifygen3.session_token=t1'),
        '/token': () => jsonResponse({ token }),
      })
    )

    function Probe() {
      const { data, isPending } = client.useSession()
      return (
        <div data-testid="out">{isPending ? 'pending' : data ? data.user.email : 'signed-out'}</div>
      )
    }

    render(<Probe />)

    await act(async () => {
      await client.signIn.email({ email: 'a@example.com', password: 'pw-12345678' })
    })

    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('a@example.com'))
  })

  test('refetch is exposed on the hook result', async () => {
    seedStoredSession()
    const token = makeJwt({ sub: 'u1', exp: FUTURE_EXP })
    const client = makeClient(mockAuthServer({ '/token': () => jsonResponse({ token }) }))

    let refetch: (() => Promise<unknown>) | undefined
    function Probe() {
      const result = client.useSession()
      refetch = result.refetch
      return <div data-testid="out">{result.data ? 'in' : 'out'}</div>
    }

    render(<Probe />)
    expect(typeof refetch).toBe('function')

    await act(async () => {
      await refetch!()
    })

    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('in'))
  })
})
