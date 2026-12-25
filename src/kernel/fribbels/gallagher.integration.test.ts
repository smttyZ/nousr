import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import { TaliaKingdomOfBanditry } from '../../equipment/taliaKingdomOfBanditry'
import { ThiefOfShootingMeteor } from '../../equipment/thiefOfShootingMeteor'
import { WhatIsReal } from '../../equipment/whatIsReal'
import { Gallagher } from '../../kits/gallagher'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, DamageRequest, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const profile = loadEnemyProfile('generic-moc')
const build: BenchmarkBuild = {
  relicSet1: Sets.ThiefOfShootingMeteor, relicSet2: Sets.ThiefOfShootingMeteor, ornamentSet: Sets.TaliaKingdomOfBanditry,
  body: Stats.OHB, feet: Stats.SPD, planarSphere: Stats.HP_P, linkRope: Stats.BE, substatRolls: { [Stats.BE]: 8 },
}

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const off = { basicEnhanced: false, breakEffectToOhbBoost: true, e1ResBuff: false, e2ResBuff: false, e6BeBuff: false, targetBesotted: false }
const gal = (conditionals: Record<string, number | boolean> = {}, eidolon = 0): KernelUnit => ({
  characterId: '1301', lightConeId: '21035', eidolon, superimposition: 1,
  characterConditionals: { ...off, ...conditionals },
  lightConeConditionals: {},
})
const price = (attacker: KernelUnit, extra: Partial<DamageRequest> = {}) =>
  kernel.actionDamage({ attacker, teammates: [], build, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }, ...extra })

describe('Gallagher in the Fribbels kernel', () => {
  // Fribbels reads the Ultimate off the E3 (Basic) line, so 165% from E3; the game raises it at E5. The kit divides it out.
  it('gives each ability the multiple the kit divides by', () => {
    for (const [eidolon, basic, nectar, ult] of [[0, 1, 2.5, 1.5], [3, 1.1, 2.75, 1.65], [5, 1.1, 2.75, 1.65]] as const) {
      expect(price(gal({}, eidolon)).hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(basic, 9)])
      expect(price(gal({ basicEnhanced: true }, eidolon)).hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(nectar, 9)])
      expect(price(gal({}, eidolon)).hits.ULT!.map((h) => h.scaling)).toEqual([expect.closeTo(ult, 9)])
    }
  })

  it('prices the two flat heals with Outgoing Healing', () => {
    for (const [eidolon, ability, flat] of [[0, 'SKILL_HEAL', 1600], [3, 'SKILL_HEAL', 1768], [0, 'TALENT_HEAL', 640], [5, 'TALENT_HEAL', 707.2]] as const) {
      const result = price(gal({}, eidolon))
      const hit = result.hits[ability]![0]!
      expect(hit.output).toBe('HEAL')
      expect(hit.damage).toBeCloseTo(flat * (1 + result.stats.OHB), 3)
    }
  })

  it('converts Break Effect to Outgoing Healing with B1, and E6 raises Break Effect and Efficiency', () => {
    const on = price(gal()).stats
    const no = price(gal({ breakEffectToOhbBoost: false })).stats
    expect(on.OHB - no.OHB).toBeCloseTo(Math.min(0.75, 0.5 * on.BE), 6)
    const e6 = price(gal({ e6BeBuff: true }, 6)).stats
    const plain = price(gal({}, 6)).stats
    expect(e6.BE - plain.BE).toBeCloseTo(0.2, 9)
    expect(e6.breakEfficiency! - plain.breakEfficiency!).toBeCloseTo(0.2, 9)
  })

  it('Besotted raises Break DMG only, by 12%, and a lower level is injected on top', () => {
    const at = (on: boolean, extra: Partial<DamageRequest> = {}) => price(gal({ targetBesotted: on }), extra).hits
    expect(at(true).BREAK![0]!.damage / at(false).BREAK![0]!.damage).toBeCloseTo(1.12, 6)
    expect(at(true).BASIC![0]!.damage).toBeCloseTo(at(false).BASIC![0]!.damage, 6)
    const inject = { injectedBuffs: [{ stat: 'VULNERABILITY' as const, value: -0.05, target: 'team' as const, damageType: 'BREAK' as const, label: 'x' }] }
    expect(at(true, inject).BREAK![0]!.damage / at(true).BREAK![0]!.damage).toBeCloseTo(1.07 / 1.12, 6)
  })

  it('as a teammate, Besotted raises an ally\'s Break DMG', () => {
    const lingsha: KernelUnit = { characterId: '1222', lightConeId: '21035', eidolon: 0, superimposition: 1, characterConditionals: { befogState: false }, lightConeConditionals: {} }
    const brk = (targetBesotted: boolean) =>
      price(lingsha, { teammates: [{ ...gal(), characterConditionals: { targetBesotted, e2ResBuff: false } }] }).hits.BREAK![0]!.damage
    expect(brk(true) / brk(false)).toBeCloseTo(1.12, 6)
  })
})

describe('his draft standard build', () => {
  it('loads with its equipment', () => {
    const file = loadStandardBuild('1301', 0)
    expect(file.character).toBe('1301')
    const { build: resolved } = resolveStandardBuild(file)
    const equipment = resolveEquipment(gal(), resolved, createRegistry([WhatIsReal, ThiefOfShootingMeteor, TaliaKingdomOfBanditry]))
    expect(equipment.sets.map((s) => [s.module.name, s.pieces])).toEqual([[Sets.ThiefOfShootingMeteor, 4], [Sets.TaliaKingdomOfBanditry, 2]])
  })
})

describe('a battle with the real kernel', () => {
  it('runs at E0 and E6: Ultimate, Nectar Blitz, heals, breaks', () => {
    for (const eidolon of [0, 6]) {
      const resolved = resolveStandardBuild(loadStandardBuild('1301', 0)).build
      const kernelUnit = { characterId: '1301', lightConeId: '21035', eidolon, superimposition: 1 }
      const stats = kernel.basicStats(kernelUnit, resolved)
      const member: MemberSetup = {
        key: 'gal',
        kit: Gallagher,
        eidolon,
        affinitiveEidolon: false,
        stats: { maxHp: stats.HP, def: stats.DEF, baseSpd: stats.SPD },
        kernel: { unit: kernelUnit, build: resolved },
        equipment: { lightCone: WhatIsReal, sets: [{ module: ThiefOfShootingMeteor, pieces: 4 }, { module: TaliaKingdomOfBanditry, pieces: 2 }] },
      }
      const battle = new Battle({
        members: [member],
        policy: [
          { unit: 'gal', use: 'ultimate', when: [] },
          { unit: 'gal', use: 'basic', when: [] },
        ],
        profile,
        enemyCount: 3,
        weaknesses: 'all',
        cycles: 5,
        start: { energy: 1, skillPoints: 3, techniques: true },
        kernel,
      })
      let ults = 0
      battle.timeline.bus.on('actionUsed', (a) => { if (a.action === 'ultimate') ults++ })
      const result = battle.run()
      expect(ults).toBeGreaterThan(1)
      expect(result.damageByAbility.gal!.ULT).toBeGreaterThan(0)
      expect(result.damageByAbility.gal!.BASIC).toBeGreaterThan(0)
      expect(result.damageByAbility.gal!.BREAK).toBeGreaterThan(0)
    }
  })
})
