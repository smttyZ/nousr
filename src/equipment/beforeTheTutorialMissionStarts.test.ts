import { describe, expect, it } from 'vitest'
import { BeforeTheTutorialMissionStarts } from './beforeTheTutorialMissionStarts'
import { coneSetup } from './coneTestKit'

const make = (superimposition = 1, enemyCount = 1) => coneSetup(BeforeTheTutorialMissionStarts, 'Nihility', { superimposition, enemyCount })
const energy = (t: ReturnType<typeof make>) => t.battle.party.get('w').energy

describe('Before the Tutorial Mission Starts (22000)', () => {
  it.each([[1, 4], [5, 8]])('S%i gives %i Energy for an attack on a DEF-reduced enemy, once however many', (s, value) => {
    const t = make(s, 3)
    for (const enemy of t.battle.enemies.ids) t.debuff('pela.exposed', { on: enemy })
    t.act('w', 'basic')
    expect(energy(t)).toBeCloseTo(value)
  })

  it('none without a DEF reduction, without an attack, or for a teammate\'s attack', () => {
    const t = make()
    t.debuff('x.other')
    t.act('w', 'basic')
    t.debuff('pela.exposed')
    t.act('w', 'skill', { attack: false })
    t.act('a', 'basic')
    expect(energy(t)).toBe(0)
  })

  it('a DEF reduction there with a chance gives that share', () => {
    const t = make()
    t.debuff('pela.exposed', { chance: 0.5 })
    t.act('w', 'basic')
    expect(energy(t)).toBeCloseTo(2)
  })

  it('refuses a bad superimposition and does nothing on another Path', () => {
    expect(() => make(6)).toThrow(/superimposition must be 1 to 5/)
    expect(coneSetup(BeforeTheTutorialMissionStarts, 'Hunt').instance()).toEqual({})
  })
})
