import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { ReturnToDarkness } from './returnToDarkness'

describe('Return to Darkness (21031)', () => {
  it('has no behaviour of its own: the CRIT Rate is Fribbels\' and there is no enemy buff to dispel', () => {
    const t = wearing(ReturnToDarkness, { path: 'Hunt' })
    t.act('basic')
    expect(t.state()).toEqual({})
  })
})
