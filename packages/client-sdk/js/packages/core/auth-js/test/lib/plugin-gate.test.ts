import { describe } from 'vitest'
import { expect } from 'vitest'
import { test } from 'vitest'

import { AuthPluginNotEnabledError } from '../../src/lib/errors'
import { gated } from '../../src/lib/plugin-gate'
import { gatedGroup } from '../../src/lib/plugin-gate'

describe('gated', () => {
  test('returns a function that rejects with AuthPluginNotEnabledError carrying operation + plugin', async () => {
    const stub = gated('op', 'plugin')
    let caught: AuthPluginNotEnabledError | undefined
    try {
      await stub()
    } catch (e) {
      caught = e as AuthPluginNotEnabledError
    }
    expect(caught).toBeInstanceOf(AuthPluginNotEnabledError)
    expect(caught?.plugin).toBe('plugin')
    // The operation is embedded at the head of the error message.
    expect(caught?.message.startsWith('op ')).toBe(true)
  })
})

describe('gatedGroup', () => {
  test('returns an object whose keys are exactly the members', () => {
    const group = gatedGroup('grp', 'plugin', ['a', 'b'])
    expect(Object.keys(group).sort()).toEqual(['a', 'b'])
  })

  test('each member rejects with AuthPluginNotEnabledError whose operation is grp.<member> and plugin is plugin', async () => {
    const group = gatedGroup('grp', 'plugin', ['a', 'b'])
    for (const member of ['a', 'b'] as const) {
      let caught: AuthPluginNotEnabledError | undefined
      try {
        await group[member]()
      } catch (e) {
        caught = e as AuthPluginNotEnabledError
      }
      expect(caught).toBeInstanceOf(AuthPluginNotEnabledError)
      expect(caught?.plugin).toBe('plugin')
      expect(caught?.message.startsWith(`grp.${member} `)).toBe(true)
    }
  })
})
