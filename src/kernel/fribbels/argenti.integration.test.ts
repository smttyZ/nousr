import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { AnInstantBeforeAGaze } from '../../equipment/anInstantBeforeAGaze'
import { InertSalsotto } from '../../equipment/index'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { Argenti, argentiScalings } from '../../kits/argenti'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Argenti through the real kernel: every hit the kit deals is priced as Fribbels prices it for the state it is dealt in. */
const build: KernelBuild = {
  relicSet1: Sets.ScholarLostInErudition,
  relicSet2: Sets.ScholarLostInErudition,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 6, [Stats.CR]: 12, [Stats.CD]: 6 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number, lightConeId = '23018') => ({ characterId: '1302', lightConeId, eidolon, superimposition: 1 })

interface State {
  stacks: number
  enhanced: boolean
  e2: boolean
  hp50: boolean
}
const request = (eidolon: number, state: State, lightConeId = '23018'): DamageRequest => ({
  attacker: {
    ...unit(eidolon, lightConeId),
    characterConditionals: { talentStacks: state.stacks, ultEnhanced: state.enhanced, ultEnhancedExtraHits: 6, e2UltAtkBuff: state.e2, enemyHp50: state.hp50 },
  },
  setConditionals: { 'Scholar Lost in Erudition': false },
  teammates: [],
  build,
  enemy: { count: 3, level: profile.level, maxToughness: 100_000, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!
const base: State = { stacks: 0, enhanced: false, e2: false, hp50: false }

describe("Argenti: Fribbels' hits agree with the kit text", () => {
  for (const eidolon of [0, 3, 5]) {
    it(`E${eidolon}: Basic, Skill and both Ultimates`, () => {
      const s = argentiScalings(eidolon)
      const small = request(eidolon, base)
      expect(hit(small, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(small, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(small, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(request(eidolon, { ...base, enhanced: true }), 'ULT').scaling).toBeCloseTo(s.enhanced + 6 * s.extraHit, 12)
    })
  }

  it('the switches move the price: stacks, E2, B3, E1, E6', () => {
    const price = (e: number, state: Partial<State>) => rate(hit(request(e, { ...base, ...state }), 'ULT'))
    expect(price(0, { stacks: 10 })).toBeGreaterThan(price(0, {}))
    expect(price(0, { hp50: true })).toBeGreaterThan(price(0, {}))
    expect(price(2, { e2: true })).toBeGreaterThan(price(2, {}))
    expect(price(1, { stacks: 5 })).toBeGreaterThan(price(0, { stacks: 5 }))
    expect(price(6, {})).toBeGreaterThan(price(5, {}))
  })

  it("An Instant Before a Gaze: Fribbels adds the Ultimate's DMG from Max Energy with no switch", () => {
    const r = request(0, base)
    const off: DamageRequest = { ...r, attacker: { ...r.attacker, lightConeConditionals: { maxEnergyDmgBoost: false } } }
    expect(rate(hit(r, 'ULT'))).toBeGreaterThan(rate(hit(off, 'ULT')))
    expect(rate(hit(r, 'SKILL'))).toBeCloseTo(rate(hit(off, 'SKILL')), 8)
    // +0.36% x 180 = 64.8% on top of Physical DMG, Scholar's 20% and the rest.
    expect(rate(hit(r, 'ULT')) / rate(hit(off, 'ULT'))).toBeGreaterThan(1.25)
  })
})

const argenti = (eidolon: number): MemberSetup => ({
  key: 'ar',
  kit: Argenti,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 103 },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: AnInstantBeforeAGaze, sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: InertSalsotto, pieces: 2 }] },
})

describe('Argenti through the real kernel', () => {
  for (const eidolon of [0, 2, 6]) {
    it(`E${eidolon}: the enhanced Ultimate, then the Skill`, () => {
      const battle = new Battle({ members: [argenti(eidolon)], policy: [], profile: { ...profile, toughness: 100_000 }, enemyCount: 3, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const s = argentiScalings(eidolon)
      const use = (name: string) => battle.member('ar').instance.actions[name]!.use()
      battle.party.setEnergy('ar', 180)
      use('ultimate')
      const e2 = eidolon >= 2
      const first = request(eidolon, { stacks: 3, enhanced: true, e2, hp50: false })
      const ult = dealt.reduce((sum, d) => sum + d.damage, 0)
      expect(ult).toBeCloseTo(rate(hit(first, 'ULT')) * (3 * s.enhanced + 6 * s.extraHit), 4)

      dealt.length = 0
      use('skill')
      // Scholar's next-Skill bonus is on after an Ultimate.
      const second = request(eidolon, { stacks: 6, enhanced: false, e2, hp50: false })
      second.setConditionals = { 'Scholar Lost in Erudition': true }
      expect(dealt.reduce((sum, d) => sum + d.damage, 0)).toBeCloseTo(rate(hit(second, 'SKILL')) * 3 * s.skill, 4)
    })
  }

  it('the shipped standard build loads and prices', () => {
    const file = loadStandardBuild('1302', 0)
    expect(file.name).toBe('Argenti')
    const resolved = resolveStandardBuild(file)
    const stats = kernel.basicStats(unit(0), resolved.build)
    expect(stats.SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
  })
})
