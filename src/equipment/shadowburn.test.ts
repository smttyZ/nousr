import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { Shadowburn } from './shadowburn'

const make = (superimposition = 1) => coneSetup(Shadowburn, 'Remembrance', { superimposition })

describe('Shadowburn (20021)', () => {
  it.each([[1, 12], [5, 20]])('S%i: the first memosprite gives 1 Skill Point and %i Energy, once', (s, value) => {
    const t = make(s)
    const points = t.battle.skillPoints
    const id = t.memo('w')
    expect([t.battle.skillPoints, t.battle.party.get('w').energy]).toEqual([points + 1, value])
    t.battle.removeMemosprite(id)
    t.memo('w')
    expect([t.battle.skillPoints, t.battle.party.get('w').energy]).toEqual([points + 1, value])
  })

  it('a teammate\'s memosprite gives nothing', () => {
    const t = make()
    const points = t.battle.skillPoints
    t.memo('a')
    expect([t.battle.skillPoints, t.battle.party.get('w').energy]).toEqual([points, 0])
  })

  it('refuses a bad superimposition and does nothing on another Path', () => {
    expect(() => make(6)).toThrow(/superimposition must be 1 to 5/)
    expect(coneSetup(Shadowburn, 'Hunt').instance()).toEqual({})
  })
})
