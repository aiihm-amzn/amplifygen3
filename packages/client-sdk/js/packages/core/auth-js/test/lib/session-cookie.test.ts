/**
 * The token-mode jar kept in a first-party cookie (lib/session-cookie.ts): its name, its
 * attributes, and how a long jar is split across cookies and read back.
 */
import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import type { CookieIO } from '../../src/lib/session-cookie'
import type { SessionCookie } from '../../src/lib/session-cookie'
import { CHUNK_LENGTH } from '../../src/lib/session-cookie'
import { CookieStorage } from '../../src/lib/session-cookie'
import { MAX_CHUNKS } from '../../src/lib/session-cookie'
import { parseCookieHeader } from '../../src/lib/session-cookie'
import { serializeCookie } from '../../src/lib/session-cookie'
import { SESSION_COOKIE_MAX_AGE } from '../../src/lib/session-cookie'
import { sessionCookieName } from '../../src/lib/session-cookie'
import { SessionJar } from '../../src/lib/token-mode'

/** A cookie jar in memory that records every write. */
function fakeCookies(initial: Record<string, string> = {}) {
  const cookies = new Map(Object.entries(initial))
  const writes: SessionCookie[][] = []
  const io: CookieIO = {
    get: (name) => cookies.get(name),
    set: (batch) => {
      writes.push(batch)
      for (const c of batch) {
        if (c.options.maxAge > 0) cookies.set(c.name, c.value)
        else cookies.delete(c.name)
      }
    },
  }
  return { io, cookies, writes }
}

describe('sessionCookieName', () => {
  test('is host-locked on a secure page and plain on an insecure one', () => {
    expect(sessionCookieName('backend-x-auth-token:session', true)).toBe(
      '__Host-backend-x-auth-token.session'
    )
    expect(sessionCookieName('backend-x-auth-token:session', false)).toBe(
      'backend-x-auth-token.session'
    )
  })

  test('replaces characters a cookie name cannot hold', () => {
    expect(sessionCookieName('my app/key:session', false)).toBe('my_app_key.session')
  })
})

describe('CookieStorage', () => {
  test('round-trips a value through one base64url cookie with the jar attributes', () => {
    const { io, cookies, writes } = fakeCookies()
    const store = new CookieStorage(io, true)
    const jar = JSON.stringify({ 'amplifygen3.session_token': { value: 't1.sig%3D', expires: 1 } })

    store.setItem('k:session', jar)

    expect(store.getItem('k:session')).toBe(jar)
    expect([...cookies.keys()]).toEqual(['__Host-k.session'])
    expect(cookies.get('__Host-k.session')).not.toMatch(/[";, ]/)
    expect(writes[0][0].options).toEqual({
      path: '/',
      sameSite: 'lax',
      secure: true,
      httpOnly: false,
      maxAge: SESSION_COOKIE_MAX_AGE,
    })
  })

  test('splits a long value into ordered chunks and joins them back', () => {
    const { io, cookies } = fakeCookies()
    const store = new CookieStorage(io, false)
    // 3 * CHUNK_LENGTH bytes encode to 4 * CHUNK_LENGTH base64url characters.
    const value = '"é'.repeat(CHUNK_LENGTH)

    store.setItem('k:session', value)

    expect([...cookies.keys()].sort()).toEqual([
      'k.session.0',
      'k.session.1',
      'k.session.2',
      'k.session.3',
    ])
    for (const chunk of cookies.values()) expect(chunk.length).toBeLessThanOrEqual(CHUNK_LENGTH)
    expect(store.getItem('k:session')).toBe(value)
  })

  test('survives a cookie layer that percent-decodes on read and percent-encodes on write', () => {
    // Next.js request.cookies / response.cookies and the cookie package both do this.
    const { io: raw, cookies } = fakeCookies()
    const framework = {
      get: (name: string) => {
        const value = raw.get(name)
        return value === undefined ? undefined : decodeURIComponent(value)
      },
      set: (written: SessionCookie[]) =>
        raw.set(written.map((c) => ({ ...c, value: encodeURIComponent(c.value) }))),
    }
    const jar = JSON.stringify({ 'amplifygen3.session_token': { value: 't1.sig%3D+/', expires: 1 } })

    new CookieStorage(framework, true).setItem('k:session', jar)

    expect(new CookieStorage(framework, true).getItem('k:session')).toBe(jar)
    expect(new CookieStorage(raw, true).getItem('k:session')).toBe(jar)
    expect(cookies.get('__Host-k.session')).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  test('refuses a value past the chunks it reads back, and leaves the stored one', () => {
    const { io } = fakeCookies()
    const store = new CookieStorage(io, false)
    store.setItem('k:session', 'kept')

    expect(() => store.setItem('k:session', 'x'.repeat(MAX_CHUNKS * CHUNK_LENGTH))).toThrow(
      /too large for the cookie store/
    )
    expect(store.getItem('k:session')).toBe('kept')
  })

  test('removes the chunks a shorter value no longer needs', () => {
    const { io, cookies } = fakeCookies()
    const store = new CookieStorage(io, false)
    store.setItem('k:session', 'y'.repeat(CHUNK_LENGTH * 2))

    store.setItem('k:session', 'short')

    expect([...cookies.keys()]).toEqual(['k.session'])
    expect(store.getItem('k:session')).toBe('short')
  })

  test('removeItem deletes every cookie of the key', () => {
    const { io, cookies } = fakeCookies({ 'k.session.0': 'a', 'k.session.1': 'b', other: '1' })
    const store = new CookieStorage(io, false)

    store.removeItem('k:session')

    expect([...cookies.keys()]).toEqual(['other'])
  })

  test('a value that is not base64url of UTF-8 reads as absent', () => {
    expect(new CookieStorage(fakeCookies({ 'k.session': '%7B%7D' }).io, false).getItem('k:session')).toBeNull()
    // 0xFF is not UTF-8.
    expect(new CookieStorage(fakeCookies({ 'k.session': '_w' }).io, false).getItem('k:session')).toBeNull()
  })

  test('backs a SessionJar: the jar applies set-session lines and sends its header from the cookie', () => {
    const { io } = fakeCookies()
    const jar = new SessionJar(new CookieStorage(io, true), 'k:session')

    jar.apply(JSON.stringify(['amplifygen3.session_token=t1.sig; Max-Age=600; Path=/']))

    expect(jar.header()).toBe('amplifygen3.session_token=t1.sig')
    expect(new SessionJar(new CookieStorage(io, true), 'k:session').sessionToken()).toBe('t1.sig')
  })
})

describe('parseCookieHeader', () => {
  test('reads each name, and a name sent twice as absent', () => {
    const parsed = parseCookieHeader('a=1; b=2; a=3; c=x=y')
    expect(parsed.get('a')).toBeUndefined()
    expect(parsed.get('b')).toBe('2')
    expect(parsed.get('c')).toBe('x=y')
  })
})

describe('serializeCookie', () => {
  test('writes the attributes document.cookie needs', () => {
    const cookie: SessionCookie = {
      name: '__Host-k.session',
      value: 'v',
      options: { path: '/', sameSite: 'lax', secure: true, httpOnly: false, maxAge: 60 },
    }
    expect(serializeCookie(cookie)).toBe(
      '__Host-k.session=v; Path=/; Max-Age=60; SameSite=Lax; Secure'
    )
    expect(serializeCookie({ ...cookie, options: { ...cookie.options, secure: false } })).toBe(
      '__Host-k.session=v; Path=/; Max-Age=60; SameSite=Lax'
    )
  })
})
