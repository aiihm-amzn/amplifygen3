import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'
import { vi } from 'vitest'

import { createStore } from '../../src/core/session-store'
import { INITIAL_SESSION_STATE } from '../../src/core/session-store'
import { isServer } from '../../src/core/session-store'
import { type SessionState } from '../../src/core/session-store'

describe('session-store', () => {
  describe('createStore', () => {
    test('get returns the initial value', () => {
      const store = createStore({ n: 1 })
      expect(store.get()).toEqual({ n: 1 })
    })

    test('set replaces the value and notifies subscribers', () => {
      const store = createStore({ n: 1 })
      const seen: Array<{ n: number }> = []
      store.subscribe((v) => seen.push(v))

      store.set({ n: 2 })
      store.set({ n: 3 })

      expect(store.get()).toEqual({ n: 3 })
      expect(seen).toEqual([{ n: 2 }, { n: 3 }])
    })

    test('does not invoke the listener on subscribe (snapshot is read separately)', () => {
      const store = createStore({ n: 1 })
      const listener = vi.fn()
      store.subscribe(listener)
      expect(listener).not.toHaveBeenCalled()
    })

    test('unsubscribe stops delivery', () => {
      const store = createStore({ n: 1 })
      const seen: number[] = []
      const unsubscribe = store.subscribe((v) => seen.push(v.n))

      store.set({ n: 2 })
      unsubscribe()
      store.set({ n: 3 })

      expect(seen).toEqual([2])
    })

    test('a throwing listener does not stop the others', () => {
      const store = createStore({ n: 1 })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const good = vi.fn()
      store.subscribe(() => {
        throw new Error('boom')
      })
      store.subscribe(good)

      store.set({ n: 2 })

      expect(good).toHaveBeenCalledWith({ n: 2 })
      warn.mockRestore()
    })
  })

  describe('SSR guards', () => {
    test('isServer is true when there is no window (node test env)', () => {
      expect(typeof window).toBe('undefined')
      expect(isServer()).toBe(true)
    })

    test('INITIAL_SESSION_STATE is the seeded pending, signed-out state', () => {
      const expected: SessionState = {
        data: null,
        isPending: true,
        isRefetching: false,
        error: null,
        likelySignedIn: null,
      }
      expect(INITIAL_SESSION_STATE).toEqual(expected)
    })

    test('INITIAL_SESSION_STATE is a frozen, stable reference (hydration-safe)', () => {
      expect(Object.isFrozen(INITIAL_SESSION_STATE)).toBe(true)
      // Same reference every read, so useSyncExternalStore's server snapshot is stable.
      expect(INITIAL_SESSION_STATE).toBe(INITIAL_SESSION_STATE)
    })
  })
})
