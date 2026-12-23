import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { ThisIsMe } from './thisIsMe'

describe('This Is Me! (21030)', () => {
  it('refuses a Preservation wearer: the DEF damage of the Ultimate is not modelled', () => {
    expect(() => setup([{ key: 'w', cone: ThisIsMe, path: 'Preservation' }])).toThrow(/This Is Me! \(21030\) is not modelled/)
  })

  it('does nothing on another Path', () => {
    expect(setup([{ key: 'w', cone: ThisIsMe, path: 'Hunt' }]).own('w')).toBeUndefined()
  })
})
