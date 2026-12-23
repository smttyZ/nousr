import { describe, expect, it } from 'vitest'
import { injectedSum, makeBattle, stubKit } from '../kits/supportTestKit'
import type { Seat } from '../kits/supportTestKit'
import { CarveTheMoonWeaveTheClouds } from './carveTheMoonWeaveTheClouds'

const wearer = (key: string, superimposition: number, path: 'Harmony' | 'Hunt' = 'Harmony'): Seat => ({
  key,
  kit: stubKit({ path }),
  lightCone: CarveTheMoonWeaveTheClouds,
  superimposition,
})
const dps: Seat = { key: 'dps', kit: stubKit(), energyRegen: 0.1 }

function setup(...seats: Seat[]) {
  const t = makeBattle([...seats, dps])
  /** What every wearer adds to an attack by `dps`: [ATK%, CRIT DMG]. */
  const added = () => {
    const buffs = t.battle.members.flatMap((m) => m.equipmentInstances[0]?.teammateState?.(t.battle.member('dps'), t.battle.primary).injectedBuffs ?? [])
    return [injectedSum(buffs, 'ATK_PERCENT'), injectedSum(buffs, 'CRIT_DMG')]
  }
  return { ...t, added, err: (key: string) => t.battle.party.get(key).energyRegen }
}

describe('Carve the Moon, Weave the Clouds', () => {
  it('a third of each effect for everyone, by superimposition, Fribbels\' switches off', () => {
    const t = setup(wearer('a', 1))
    expect(t.added()[0]).toBeCloseTo(0.1 / 3)
    expect(t.added()[1]).toBeCloseTo(0.12 / 3)
    expect(t.err('dps')).toBeCloseTo(0.1 + 0.06 / 3)
    expect(t.err('a')).toBeCloseTo(0.02)
    const equipment = t.battle.member('a').equipmentInstances[0]!
    const off = { atkBuffActive: false, cdBuffActive: false, errBuffActive: false }
    expect(equipment.teammateState!(t.battle.member('dps'), t.battle.primary).lightConeConditionals).toEqual(off)
    const own = equipment.attackerState!(t.battle.primary)
    expect(own.lightConeConditionals).toEqual(off)
    expect(injectedSum(own.injectedBuffs, 'ATK_PERCENT')).toBeCloseTo(0.1 / 3)
    const s5 = setup(wearer('a', 5))
    expect(s5.added()).toEqual([expect.closeTo(0.2 / 3), expect.closeTo(0.24 / 3)])
    expect(s5.err('a')).toBeCloseTo(0.04)
  })
  it('two wearers draw on their own and each type counts once: 1/3 of the better, 2/9 of the other', () => {
    const t = setup(wearer('a', 1), wearer('b', 5))
    expect(t.added()[0]).toBeCloseTo(0.2 / 3 + (0.1 * 2) / 9)
    expect(t.added()[1]).toBeCloseTo(0.24 / 3 + (0.12 * 2) / 9)
    expect(t.err('dps')).toBeCloseTo(0.1 + 0.12 / 3 + (0.06 * 2) / 9)
    const equal = setup(wearer('a', 1), wearer('b', 1))
    expect(equal.added()[0]).toBeCloseTo((0.1 * 5) / 9)
  })
  it('is removed when its wearer is knocked down, and the next one moves up', () => {
    const t = setup(wearer('a', 1), wearer('b', 5))
    t.battle.party.takeDamage('b', 2e6, 'b')
    expect(t.added()[0]).toBeCloseTo(0.1 / 3)
    expect(t.err('dps')).toBeCloseTo(0.12)
    t.battle.party.takeDamage('a', 2e6, 'a')
    expect(t.added()).toEqual([0, 0])
    expect(t.err('dps')).toBeCloseTo(0.1)
  })
  it('does nothing for a wearer of another Path; rejects a bad superimposition', () => {
    const t = setup(wearer('a', 1, 'Hunt'))
    expect(t.added()).toEqual([0, 0])
    expect(t.err('dps')).toBeCloseTo(0.1)
    expect(() => setup(wearer('a', 6))).toThrow(/superimposition must be 1 to 5/)
  })
})
