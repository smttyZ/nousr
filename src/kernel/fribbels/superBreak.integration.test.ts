import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import type { ConditionalValues, DamageRequest } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The Super Break price the battle multiplies (`DamageRequest.superBreak`), against Fribbels' own Super Break for a team with the
 * Harmony Trailblazer (8006): 160% with one enemy, on each hit's toughness.
 */
let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const request = (attacker: string, trailblazer: ConditionalValues, extra: Partial<DamageRequest> = {}): DamageRequest => ({
  attacker: { characterId: attacker, lightConeId: '20000', eidolon: 0, superimposition: 1 },
  teammates: [{ characterId: '8006', lightConeId: '20000', eidolon: 0, superimposition: 1, characterConditionals: trailblazer }],
  build: {
    relicSet1: Sets.MusketeerOfWildWheat,
    relicSet2: Sets.MusketeerOfWildWheat,
    ornamentSet: Sets.SpaceSealingStation,
    body: Stats.ATK_P,
    feet: Stats.SPD,
    planarSphere: Stats.ATK_P,
    linkRope: Stats.BE,
    substatRolls: { [Stats.BE]: 10 },
  },
  enemy: { weaknessBroken: true },
  ...extra,
})

describe("Super Break DMG: the adapter's price is Fribbels'", () => {
  // Pela (Ice) and Acheron (Lightning): a Basic ATK is 10 of Fribbels' toughness, NouSR's 30.
  for (const id of ['1106', '1308']) {
    it(`${id}: a Basic ATK's Super Break is 1.6 times the price of 30 toughness`, () => {
      const own = kernel.actionDamage(request(id, { superBreakDmg: true }))
      const base = kernel.actionDamage(request(id, { superBreakDmg: false }))
      const price = kernel.actionDamage(request(id, { superBreakDmg: false }, { superBreak: true }))
      expect(price.hits.SUPER_BREAK).toHaveLength(1)
      const unit = price.hits.SUPER_BREAK![0]!.damage
      expect(unit).toBeGreaterThan(0)
      expect(own.damage.BASIC! - base.damage.BASIC!).toBeCloseTo(1.6 * unit, 4)
      // Asking for it changes nothing else.
      expect({ ...price.damage, SUPER_BREAK: undefined }).toEqual({ ...base.damage, SUPER_BREAK: undefined })
      expect(base.hits.SUPER_BREAK).toBeUndefined()
    })
  }

  it('grows with Break Effect, and is x0.9 on an enemy that is not broken', () => {
    const at = (value: number, weaknessBroken = true) => {
      const answer = kernel.actionDamage(request('1106', { superBreakDmg: false }, { superBreak: true, enemy: { weaknessBroken }, injectedBuffs: [{ stat: 'BREAK_EFFECT', value, target: 'self', label: 'test' }] }))
      return { unit: answer.hits.SUPER_BREAK![0]!.damage, be: answer.stats.BE }
    }
    const [low, high] = [at(0), at(1)]
    expect(high.unit / low.unit).toBeCloseTo((1 + high.be) / (1 + low.be), 9)
    expect(high.be).toBeCloseTo(low.be + 1, 9)
    expect(at(0, false).unit / low.unit).toBeCloseTo(0.9, 9)
  })

  it('leaves Weakness Break Efficiency out: the battle has it in the toughness already', () => {
    // Ruan Mei's Skill: +50% Weakness Break Efficiency (and a DMG increase, which Super Break DMG does not take).
    const at = (skillOvertoneBuff: boolean) => {
      const r = request('1106', { superBreakDmg: false }, { superBreak: true })
      r.teammates.push({ characterId: '1303', lightConeId: '20000', eidolon: 0, superimposition: 1, characterConditionals: { skillOvertoneBuff } })
      const answer = kernel.actionDamage(r)
      return { unit: answer.hits.SUPER_BREAK![0]!.damage, efficiency: answer.stats.breakEfficiency }
    }
    const [off, on] = [at(false), at(true)]
    expect(on.efficiency! - off.efficiency!).toBeCloseTo(0.5, 9)
    expect(on.unit).toBeCloseTo(off.unit, 9)
  })

  it("refuses a request with Fribbels' own switch on as well", () => {
    expect(() => kernel.actionDamage(request('1106', { superBreakDmg: true }, { superBreak: true }))).toThrow('counts twice')
  })
})
