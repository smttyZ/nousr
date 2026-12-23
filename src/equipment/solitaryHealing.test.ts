import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { SolitaryHealing } from './solitaryHealing'

const make = () => coneSetup(SolitaryHealing, 'Nihility')

describe('Solitary Healing (24003)', () => {
  it('is on from the start of the wearer\'s Ultimate', () => {
    const t = make()
    t.act('w', 'skill')
    t.act('a', 'ultimate')
    expect(t.own('postUltDotDmgBuff')).toBe(false)
    let during: unknown
    t.act('w', 'ultimate', { effect: () => { during = t.own('postUltDotDmgBuff') } })
    expect(during).toBe(true)
    expect(t.own('postUltDotDmgBuff')).toBe(true)
  })

  it('lasts 2 of the wearer\'s turns, counted at their end', () => {
    const t = make()
    t.act('w', 'ultimate')
    t.turn('w')
    t.turn('w', () => expect(t.own('postUltDotDmgBuff')).toBe(true))
    expect(t.own('postUltDotDmgBuff')).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(SolitaryHealing, 'Hunt').instance()).toEqual({})
  })
})
