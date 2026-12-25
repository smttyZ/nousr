import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import { ScentAloneStaysTrue } from '../../equipment/scentAloneStaysTrue'
import { TaliaKingdomOfBanditry } from '../../equipment/taliaKingdomOfBanditry'
import { ThiefOfShootingMeteor } from '../../equipment/thiefOfShootingMeteor'
import { fuyuanId, Lingsha } from '../../kits/lingsha'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, DamageRequest, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const profile = loadEnemyProfile('generic-moc')
const build: BenchmarkBuild = {
  relicSet1: Sets.ThiefOfShootingMeteor, relicSet2: Sets.ThiefOfShootingMeteor, ornamentSet: Sets.TaliaKingdomOfBanditry,
  body: Stats.OHB, feet: Stats.SPD, planarSphere: Stats.ATK_P, linkRope: Stats.BE, substatRolls: { [Stats.BE]: 8, [Stats.ATK_P]: 6 },
}

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const off = { befogState: false, e1DefShred: false, e2BeBuff: false, e6ResShred: false }
const ling = (conditionals: Record<string, number | boolean> = {}, eidolon = 0): KernelUnit => ({
  characterId: '1222', lightConeId: '23032', eidolon, superimposition: 1,
  characterConditionals: { ...off, ...conditionals },
  lightConeConditionals: { woefreeState: false },
})
const price = (attacker: KernelUnit, extra: Partial<DamageRequest> = {}) =>
  kernel.actionDamage({ attacker, teammates: [], build, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }, ...extra })

describe('Lingsha in the Fribbels kernel', () => {
  it('gives each ability the multiple the kit divides by', () => {
    const result = price(ling())
    expect(result.hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(1, 9)])
    expect(result.hits.SKILL!.map((h) => h.scaling)).toEqual([expect.closeTo(0.8, 9)])
    expect(result.hits.ULT!.map((h) => h.scaling)).toEqual([expect.closeTo(1.5, 9)])
    // Fribbels folds Fuyuan's two 75% hits into one.
    expect(result.hits.FUA!.map((h) => h.scaling)).toEqual([expect.closeTo(1.5, 9)])
  })

  it('prices the three heals from ATK, flat and Outgoing Healing, one application', () => {
    for (const [eidolon, ability, share, flat] of [
      [0, 'SKILL_HEAL', 0.14, 420], [5, 'SKILL_HEAL', 0.148, 467.25], [0, 'ULT_HEAL', 0.12, 360], [3, 'ULT_HEAL', 0.128, 400.5],
      [0, 'FUA_HEAL', 0.12, 360], [3, 'FUA_HEAL', 0.128, 400.5],
    ] as const) {
      const result = price(ling({}, eidolon))
      const hit = result.hits[ability]![0]!
      expect(hit.output).toBe('HEAL')
      expect(hit.damage).toBeCloseTo((share * result.stats.ATK + flat) * (1 + result.stats.OHB), 3)
    }
  })

  it('converts Break Effect to ATK and Outgoing Healing only with trace B1', () => {
    const on = price(ling({ beConversion: true })).stats
    const no = price(ling({ beConversion: false })).stats
    expect(on.OHB - no.OHB).toBeCloseTo(Math.min(0.2, 0.1 * on.BE), 6)
    expect(on.ATK).toBeGreaterThan(no.ATK)
  })

  it('E1 raises Break Efficiency for her and for Fuyuan, E2 the Break Effect, Befog the Break DMG, E6 lowers RES', () => {
    expect(price(ling({}, 1)).stats.breakEfficiency! - price(ling()).stats.breakEfficiency!).toBeCloseTo(0.5, 9)
    expect(price(ling({ e2BeBuff: true }, 2)).stats.BE - price(ling({}, 2)).stats.BE).toBeCloseTo(0.4, 9)
    const brk = (on: boolean) => price(ling({ befogState: on })).hits.BREAK![0]!.damage
    expect(brk(true) / brk(false)).toBeCloseTo(1.25, 6)
    const res = (on: boolean) => price(ling({ e6ResShred: on }, 6)).hits.FUA![0]!
    // A Fire-weak enemy has 0% RES here, so -20% is x 1.2. The hit's own multiple also grows in Fribbels, which the kit does not read.
    expect((res(true).damage / res(true).scaling!) / (res(false).damage / res(false).scaling!)).toBeCloseTo(1.2, 6)
  })

  it('injects a lower Befog level on Break DMG only', () => {
    const inject = { injectedBuffs: [{ stat: 'VULNERABILITY' as const, value: -0.1, target: 'team' as const, damageType: 'BREAK' as const, label: 'x' }] }
    const state = ling({ befogState: true })
    expect(price(state, inject).hits.BREAK![0]!.damage / price(state).hits.BREAK![0]!.damage).toBeCloseTo(1.15 / 1.25, 6)
    expect(price(state, inject).hits.BASIC![0]!.damage).toBeCloseTo(price(state).hits.BASIC![0]!.damage, 6)
  })

  it('Scent Alone Stays True adds its Break Effect and its two switches as a teammate', () => {
    const bare = { ...ling(), lightConeId: '21035' }
    const none = { ...build, substatRolls: {} }
    expect(kernel.basicStats(ling(), none).BE - kernel.basicStats({ ...bare, lightConeConditionals: {} }, none).BE).toBeCloseTo(0.6 - 0.24, 6)
    const gallagher: KernelUnit = { characterId: '1301', lightConeId: '21035', eidolon: 0, superimposition: 1, characterConditionals: { targetBesotted: false, basicEnhanced: false }, lightConeConditionals: {} }
    const taken = (woefreeState: boolean, additionalVulnerability: boolean) => price(gallagher, {
      teammates: [{ ...ling(), characterConditionals: off, lightConeConditionals: { woefreeState, additionalVulnerability } }],
    }).hits.BASIC![0]!.damage
    expect(taken(true, false) / taken(false, false)).toBeCloseTo(1.1, 6)
    expect(taken(true, true) / taken(false, false)).toBeCloseTo(1.18, 6)
  })
})

describe('her draft standard build', () => {
  it('loads with its equipment', () => {
    const file = loadStandardBuild('1222', 0)
    expect(file.character).toBe('1222')
    const { build: resolved } = resolveStandardBuild(file)
    const equipment = resolveEquipment(ling(), resolved, createRegistry([ScentAloneStaysTrue, ThiefOfShootingMeteor, TaliaKingdomOfBanditry]))
    expect(equipment.sets.map((s) => [s.module.name, s.pieces])).toEqual([[Sets.ThiefOfShootingMeteor, 4], [Sets.TaliaKingdomOfBanditry, 2]])
  })
})

describe('a battle with the real kernel', () => {
  it('runs at E0 and E6: Fuyuan acts, breaks, heals', () => {
    for (const eidolon of [0, 6]) {
      const resolved = resolveStandardBuild(loadStandardBuild('1222', 0)).build
      const unit = (key: string): MemberSetup => {
        const kernelUnit = { characterId: '1222', lightConeId: '23032', eidolon, superimposition: 1 }
        const stats = kernel.basicStats(kernelUnit, resolved)
        return {
          key,
          kit: Lingsha,
          eidolon,
          affinitiveEidolon: false,
          stats: { maxHp: stats.HP, def: stats.DEF, baseSpd: stats.SPD },
          kernel: { unit: kernelUnit, build: resolved },
          equipment: { lightCone: ScentAloneStaysTrue, sets: [{ module: ThiefOfShootingMeteor, pieces: 4 }, { module: TaliaKingdomOfBanditry, pieces: 2 }] },
        }
      }
      const battle = new Battle({
        members: [unit('ling')],
        policy: [
          { unit: 'ling', use: 'ultimate', when: [] },
          { unit: 'ling', use: 'skill', when: [{ what: 'ling.fuyuan_count', max: 2 }] },
          { unit: 'ling', use: 'basic', when: [] },
        ],
        profile,
        enemyCount: 3,
        weaknesses: 'all',
        cycles: 5,
        start: { energy: 1, skillPoints: 3, techniques: true },
        kernel,
      })
      let woefree = false
      let summoned = 0
      battle.timeline.bus.on('modifierApplied', ({ modifier }) => { woefree ||= modifier.id === 'lightcone.23032.woefree:ling' })
      battle.timeline.bus.on('actionUsed', (a) => { if (a.summon === fuyuanId('ling')) summoned++ })
      const result = battle.run()
      expect(woefree).toBe(true)
      expect(summoned).toBeGreaterThan(3)
      expect(result.damageByAbility.ling!.FUA).toBeGreaterThan(0)
      expect(result.damageByAbility.ling!.BREAK).toBeGreaterThan(0)
    }
  })
})
