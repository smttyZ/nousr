import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { ColorsForTomorrow } from '../../equipment/colorsForTomorrow'
import { DreamlitActor } from '../../equipment/dreamlitActor'
import { createRegistry, lightConeWithoutBehaviour, resolveEquipment, setWithoutBehaviour } from '../../equipment/equipment'
import { LushakaTheSunkenSeas } from '../../equipment/lushakaTheSunkenSeas'
import { PasserbyOfWanderingCloud } from '../../equipment/passerbyOfWanderingCloud'
import type { Kit } from '../../kits/kit'
import { Pearl } from '../../kits/pearl'
import { Tribbie } from '../../kits/tribbie'
import { YaoGuang } from '../../kits/yaoGuang'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, DamageRequest, ExtraHit, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const profile = loadEnemyProfile('generic-moc')
const build: BenchmarkBuild = {
  relicSet1: Sets.DreamlitActor, relicSet2: Sets.DreamlitActor, ornamentSet: Sets.InertSalsotto,
  body: Stats.DEF_P, feet: Stats.SPD, planarSphere: Stats.DEF_P, linkRope: Stats.ERR, substatRolls: { [Stats.DEF_P]: 8, [Stats.DEF]: 8, [Stats.SPD]: 8 },
}

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const pearl = (conditionals: Record<string, number | boolean> = {}, eidolon = 0): KernelUnit => ({
  characterId: '1503', lightConeId: '23055', eidolon, superimposition: 1,
  characterConditionals: { deepLearning: false, certifiedBanger: false, certifiedBangerStacks: 0, punchlineStacks: 0, ...conditionals },
  lightConeConditionals: { inkSplashVulnerability: false },
})
/** Pearl as a teammate: Fribbels' teammate conditionals have no Basic ATK switches. */
const pearlMate = (conditionals: Record<string, number | boolean>, eidolon = 0): KernelUnit => ({
  characterId: '1503', lightConeId: '23055', eidolon, superimposition: 1,
  characterConditionals: { certifiedBangerStacks: 0, punchlineStacks: 0, elationSkillProc: false, deepLearning: false, ...conditionals },
  lightConeConditionals: { inkSplashVulnerability: false },
})
const yg = (): KernelUnit => ({
  characterId: '1502', lightConeId: '21018', eidolon: 0, superimposition: 1,
  characterConditionals: { skillZoneActive: false, ultResPenBuff: false, woesWhisperVulnerability: false, certifiedBanger: false },
})
const price = (attacker: KernelUnit, extra: Partial<DamageRequest> = {}) =>
  kernel.actionDamage({ attacker, teammates: [], build, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }, ...extra })

describe('Pearl in the Fribbels kernel', () => {
  it('prices her Basic ATK at 90% DEF (99% E3), enhanced at 100% (110%), and appends the 15% hit only with both switches', () => {
    for (const [eidolon, plain, enhanced, elation] of [[0, 0.9, 1, 0.15], [3, 0.99, 1.1, 0.1625]] as const) {
      expect(price(pearl({}, eidolon)).hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(plain, 9)])
      const on = price(pearl({ deepLearning: true, certifiedBanger: true }, eidolon), { teammates: [yg()] })
      expect(on.hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(enhanced, 9), expect.closeTo(elation, 9)])
      expect(price(pearl({ deepLearning: true }, eidolon), { teammates: [yg()] }).hits.BASIC).toHaveLength(1)
    }
  })

  it('prices her heals from DEF, flat and OHB, one application', () => {
    for (const [eidolon, ability, share, flat, c] of [
      [0, 'SKILL_HEAL', 0.12, 240, {}], [5, 'SKILL_HEAL', 0.132, 264, {}],
      [0, 'BASIC_HEAL', 0.08, 160, { deepLearning: true }], [3, 'BASIC_HEAL', 0.088, 176, { deepLearning: true }],
    ] as const) {
      const result = price(pearl({ ...c, lowestHpTargetHeal: false }, eidolon))
      const hit = result.hits[ability]![0]!
      expect(hit.output).toBe('HEAL')
      expect(hit.damage).toBeCloseTo((share * result.stats.DEF + flat) * (1 + result.stats.OHB), 3)
    }
  })

  it('prices the Elation extra hits on a teammate own stats, scaled by the multiple and the Certified Banger count', () => {
    const hit = (punchline: number): ExtraHit => ({ id: 'pearl.portrait', damageType: 'ELATION', multiple: 1, punchline })
    const at = (punchline: number) => price(yg(), { extraHits: [hit(punchline)] }).hits.EXTRA![0]!
    expect(at(0).damage).toBeGreaterThan(0)
    expect(at(0).scaling).toBeCloseTo(1, 9)
    expect(at(240).damage / at(0).damage).toBeCloseTo(3.5, 6)
  })

  it('gives a teammate E6 RES PEN only under Deep Learning', () => {
    const teammate = (deepLearning: boolean, eidolon: number) =>
      price(yg(), { teammates: [pearlMate({ deepLearning, e1ElationShare: false, e2Merrymake: false }, eidolon)] }).hits.BASIC![0]!.damage
    expect(teammate(true, 6) / teammate(false, 6)).toBeCloseTo(1.2 / 1, 6)
    expect(teammate(true, 0)).toBeCloseTo(teammate(false, 0), 6)
  })

  it('knows the light cone switch and the two forms of Dreamlit Actor the modules use', () => {
    const teammate = (on: boolean) => price(yg(), {
      teammates: [{ ...pearlMate({}), lightConeConditionals: { inkSplashVulnerability: on } }],
    }).hits.BASIC![0]!.damage
    expect(teammate(true) / teammate(false)).toBeCloseTo(1.22, 6)

    const mine = (value: number) => price(pearl({ punchlineStacks: 20 }), { setConditionals: { [Sets.DreamlitActor]: value } })
    // Value 1's Elation is outgoing only: nothing changes for the wearer. Value 2 adds only the CRIT DMG.
    expect(mine(1).stats.CD).toBeCloseTo(mine(0).stats.CD, 9)
    expect(mine(1).hits.ELATION_SKILL![0]!.damage).toBeCloseTo(mine(0).hits.ELATION_SKILL![0]!.damage, 6)
    expect(mine(2).stats.CD - mine(0).stats.CD).toBeCloseTo(0.12, 9)

    const target = (on: boolean) => price(yg(), {
      teammates: [{ ...pearlMate({}), ...(on && { teamRelicSet: Sets.DreamlitActor }) }],
    })
    expect(target(true).stats.CD - target(false).stats.CD).toBeCloseTo(0.12, 9)
    expect(target(true).hits.ELATION_SKILL![0]!.damage).toBeGreaterThan(target(false).hits.ELATION_SKILL![0]!.damage)
  })
})

describe('her draft standard build', () => {
  it('loads and reaches the DEF her trace B1 asks for', () => {
    const file = loadStandardBuild('1503', 0)
    expect(file.character).toBe('1503')
    const { build: resolved } = resolveStandardBuild(file)
    expect(kernel.basicStats(pearl(), resolved).DEF).toBeGreaterThan(2400)
    const modules = [ColorsForTomorrow, DreamlitActor, PasserbyOfWanderingCloud, LushakaTheSunkenSeas]
    const equipment = resolveEquipment(pearl(), resolved, createRegistry(modules))
    expect(equipment.sets.map((s) => [s.module.name, s.pieces])).toEqual([[Sets.DreamlitActor, 4], [Sets.LushakaTheSunkenSeas, 2]])
    expect(PasserbyOfWanderingCloud.name).toBe(Sets.PasserbyOfWanderingCloud)
  })
})

describe('a battle with the real kernel', () => {
  const standard = () => resolveStandardBuild(loadStandardBuild('1503', 0)).build
  const unit = (kit: Kit, key: string, lightConeId: string, baseSpd: number, eidolon: number, b: BenchmarkBuild): MemberSetup => {
    const kernelUnit = { characterId: kit.characterId, lightConeId, eidolon, superimposition: 1 }
    const stats = kernel.basicStats(kernelUnit, b)
    const none = setWithoutBehaviour({ type: 'ornament', name: b.ornamentSet, reason: 'Fribbels prices it' })
    return {
      key,
      kit,
      eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: stats.HP, def: stats.DEF, baseSpd },
      kernel: { unit: kernelUnit, build: b },
      equipment: {
        lightCone: key === 'pearl' ? ColorsForTomorrow : lightConeWithoutBehaviour({ id: lightConeId, name: 'x', reason: 'test' }),
        sets: key === 'pearl'
          ? [{ module: DreamlitActor, pieces: 4 }, { module: LushakaTheSunkenSeas, pieces: 2 }]
          : [{ module: PasserbyOfWanderingCloud, pieces: 4 }, { module: none, pieces: 2 }],
      },
    }
  }

  it('runs at E0 and E6: Deep Learning, the extra hits on the AA, the Elation Skill marks, heals and energy', () => {
    for (const eidolon of [0, 6]) {
      const passerby: BenchmarkBuild = { ...build, relicSet1: Sets.PasserbyOfWanderingCloud, relicSet2: Sets.PasserbyOfWanderingCloud }
      const battle = new Battle({
        members: [
          unit(Pearl, 'pearl', '23055', 160, eidolon, standard()),
          unit(YaoGuang, 'yg', '21018', 140, 0, passerby),
          unit(Tribbie, 'tribbie', '21018', 120, 0, passerby),
        ],
        policy: [
          { unit: 'pearl', use: 'ultimate', target: 'yg', when: [] },
          { unit: 'pearl', use: 'skill', when: [{ what: 'pearl.deep_learning', is: false }] },
          { unit: 'pearl', use: 'basic', when: [] },
          { unit: 'yg', use: 'ultimate', when: [] },
          { unit: 'yg', use: 'basic', when: [] },
          { unit: 'tribbie', use: 'basic', when: [] },
        ],
        profile,
        enemyCount: 3,
        weaknesses: 'all',
        cycles: 5,
        start: { energy: 1, skillPoints: 3, techniques: true },
        kernel,
      })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      let dreamlit = false
      battle.timeline.bus.on('modifierApplied', ({ modifier }) => { dreamlit ||= modifier.id === 'set.133.elation:pearl' && modifier.target === 'yg' })
      const result = battle.run()
      expect(dreamlit).toBe(true)
      expect(result.damageByAbility.pearl!.BASIC).toBeGreaterThan(0)
      expect(result.damageByAbility.yg!.EXTRA).toBeGreaterThan(0)
      expect(result.damageByAbility.tribbie!.EXTRA).toBeGreaterThan(0)
      // The AA's 60% (and at E6 240%) hits on the enemies.
      const portrait = eidolon >= 3 ? 0.66 : 0.6
      expect(dealt.some((d) => d.attacker === 'yg' && d.ability === 'EXTRA' && Math.abs(d.scaling - portrait) < 1e-9)).toBe(true)
      expect(dealt.some((d) => d.attacker === 'yg' && Math.abs(d.scaling - 2.4) < 1e-9)).toBe(eidolon >= 6)
    }
  })
})
