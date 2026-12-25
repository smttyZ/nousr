import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { GeniusesGreetings } from './geniusesGreetings'

const make = () => coneSetup(GeniusesGreetings, 'Remembrance')

describe("Geniuses' Greetings (21051)", () => {
  it('is on after the wearer\'s Ultimate, which itself does not have it', () => {
    const t = make()
    t.act('w', 'basic')
    t.act('a', 'ultimate')
    let during: unknown
    t.act('w', 'ultimate', { effect: () => { during = t.own('basicDmgBoost') } })
    expect(during).toBe(false)
    expect(t.own('basicDmgBoost')).toBe(true)
  })

  it('lasts 3 of the wearer\'s turns, counted at their end', () => {
    const t = make()
    t.act('w', 'ultimate')
    t.turn('w')
    t.turn('w')
    t.turn('w', () => expect(t.own('basicDmgBoost')).toBe(true))
    expect(t.own('basicDmgBoost')).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(GeniusesGreetings, 'Hunt').instance()).toEqual({})
  })
})
