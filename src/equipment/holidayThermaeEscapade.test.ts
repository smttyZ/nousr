import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { HolidayThermaeEscapade, THERMAE_VULNERABILITY } from './holidayThermaeEscapade'

const make = (enemyCount = 1) => coneSetup(HolidayThermaeEscapade, 'Nihility', { enemyCount })

describe('Holiday Thermae Escapade (21061)', () => {
  it('after the wearer attacks, every enemy hit is vulnerable, for it and teammates; the attack itself inflicted it', () => {
    const t = make(3)
    expect(t.own('vulnerability')).toBe(false)
    t.act('w', 'basic')
    for (const enemy of t.battle.enemies.ids) expect(t.own('vulnerability', enemy)).toBe(true)
    expect(t.teammate().lightConeConditionals).toEqual({ vulnerability: true })
    expect(t.log[0]!.debuffed).toHaveLength(3)
    expect(t.log[0]!.debuffChance[t.enemy]).toBe(1)
    expect(t.battle.timeline.modifiers.get(t.enemy, THERMAE_VULNERABILITY)!.debuff).toBe(true)
  })

  it('a single hit marks only its target', () => {
    const t = make(3)
    t.act('w', 'basic', { attack: 'single' })
    expect(t.battle.enemies.ids.filter((e) => t.own('vulnerability', e))).toEqual([t.enemy])
  })

  it('a teammate\'s attack and an action with no attack give none', () => {
    const t = make()
    t.act('a', 'basic')
    t.act('w', 'skill', { attack: false })
    expect(t.own('vulnerability')).toBe(false)
  })

  it('lasts 2 of the enemy\'s turns, counted at their end', () => {
    const t = make()
    t.act('w', 'basic')
    t.turn(t.enemy)
    t.turn(t.enemy, () => expect(t.own('vulnerability')).toBe(true))
    expect(t.own('vulnerability')).toBe(false)
    expect(t.battle.timeline.modifiers.has(t.enemy, THERMAE_VULNERABILITY)).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(HolidayThermaeEscapade, 'Hunt').instance()).toEqual({})
  })
})
