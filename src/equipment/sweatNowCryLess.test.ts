import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { SweatNowCryLess } from './sweatNowCryLess'

describe('Sweat Now, Cry Less (21052)', () => {
  it('is on only while a memosprite of the wearer\'s is on the field', () => {
    const t = coneSetup(SweatNowCryLess, 'Remembrance')
    t.memo('a')
    expect(t.own('dmgBoost')).toBe(false)
    const id = t.memo('w')
    expect(t.own('dmgBoost')).toBe(true)
    t.battle.removeMemosprite(id)
    expect(t.own('dmgBoost')).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(SweatNowCryLess, 'Hunt').instance()).toEqual({})
  })
})
