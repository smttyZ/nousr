import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { HiddenShadow } from './hiddenShadow'

describe('Hidden Shadow (20018)', () => {
  it('refuses a Nihility wearer', () => {
    expect(() => coneSetup(HiddenShadow, 'Nihility')).toThrow(/Hidden Shadow \(20018\) is not modelled/)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(HiddenShadow, 'Hunt').instance()).toEqual({})
  })
})
