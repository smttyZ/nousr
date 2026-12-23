import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { ThisIsMe } from './thisIsMe'

describe('This Is Me!', () => {
  it('supplies nothing: the Ultimate\'s DEF damage is not modelled', () => {
    const t = setup([{ key: 'w', cone: ThisIsMe }])
    expect(t.own('w')).toBeUndefined()
  })
})
