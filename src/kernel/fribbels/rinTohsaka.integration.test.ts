import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import { FlickeringStars } from '../../equipment/flickeringStars'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import type { Kit } from '../../kits/kit'
import { RinTohsaka, rinTohsakaScalings } from '../../kits/rinTohsaka'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Rin Tohsaka through the real kernel: her parts against Fribbels' own lumped multiples, what reaches Archer (Elegant Conduct,
 * the Joint Follow-Up's half), E2, the light cone's switch, the standard build, and a short run with a stand-in Archer.
 */

const build: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 4, [Stats.CR]: 10, [Stats.CD]: 12 },
}
const enemy = { count: 3, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true, effectResistance: 0, weaknessBroken: false }
const unit = (characterId: string, lightConeId: string, eidolon = 0): KernelUnit => ({ characterId, lightConeId, eidolon, superimposition: 1 })
const rinUnit = (eidolon = 0, characterConditionals: Record<string, number | boolean> = {}) => ({
  ...unit('1508', '23061', eidolon),
  characterConditionals,
})
const archerUnit = unit('1015', '23024')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)
const price = (attacker: DamageRequest['attacker'], teammates: DamageRequest['teammates'] = []) => kernel.actionDamage({ attacker, teammates, build, enemy })

describe('Rin Tohsaka through the real kernel', () => {
  it("her multiples are Fribbels' own: Basic, Skill, Enhanced Skill per enemy, Ultimate, Joint Follow-Up", () => {
    for (const eidolon of [0, 3, 5]) {
      const s = rinTohsakaScalings(eidolon)
      const off = price(rinUnit(eidolon, { enhancedSkill: false }), [archerUnit]).hits
      near(off.BASIC![0]!.scaling!, s.basic)
      near(off.SKILL![0]!.scaling!, s.skill)
      near(off.ULT![0]!.scaling!, s.ultMain)
      near(off.UNIQUE![0]!.scaling!, s.joint)
      for (const bounces of [0, 9, 33]) {
        const on = price(rinUnit(eidolon, { enhancedSkill: true, skillBounces: bounces, enhancedSkillSpConsumed: 5 })).hits
        near(on.SKILL![0]!.scaling!, s.enhancedAoe + (s.bounce * bounces) / 3)
      }
    }
  })

  it("Archer's half of the Joint Follow-Up is his UNIQUE hit at her Talent level, only with her in the team", () => {
    for (const eidolon of [0, 5]) {
      near(price(archerUnit, [rinUnit(eidolon)]).hits.UNIQUE![0]!.scaling!, rinTohsakaScalings(eidolon).joint)
    }
    expect(price(archerUnit).hits.UNIQUE ?? []).toHaveLength(0)
  })

  it('Elegant Conduct reaches Archer and no one else; E2 multiplies an ally Skill by 1.3; the Crown ignores DEF', () => {
    const cond = (c: Record<string, boolean>) => ({ ...rinUnit(0), characterConditionals: c })
    const off = { elegantConduct: false, talentCdBuff: false, ultDmgTakenDebuff: false, e2Buffs: false }
    const on = { ...off, elegantConduct: true }
    expect(price(archerUnit, [cond(on)]).stats.ATK).toBeGreaterThan(price(archerUnit, [cond(off)]).stats.ATK + 500)
    const pela = unit('1106', '23024')
    near(price(pela, [cond(on)]).stats.ATK, price(pela, [cond(off)]).stats.ATK)

    near(price(archerUnit, [cond({ ...off, talentCdBuff: true })]).stats.CD - price(archerUnit, [cond(off)]).stats.CD, 0.7)

    const e2 = (e2Buffs: boolean) => price(archerUnit, [{ ...rinUnit(2), characterConditionals: { ...off, e2Buffs } }]).damage.SKILL!
    near(e2(true) / e2(false), 1.3)

    const crown = (radiantCrown: boolean) => price(archerUnit, [{ ...cond(off), lightConeConditionals: { radiantCrown } }]).damage.SKILL!
    expect(crown(true)).toBeGreaterThan(crown(false))
  })

  it('the standard build loads and her modules resolve', () => {
    const file = loadStandardBuild('1508', 0)
    const { build: standard, report } = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(rinUnit(), b).SPD })
    expect(report.path).toBe('file')
    expect(report.spd?.missedBy).toBeUndefined()
    const registry = createRegistry([FlickeringStars, GeniusOfBrilliantStars, TengokuLivestream])
    expect(() => resolveEquipment(rinUnit(), standard, registry)).not.toThrow()
    const stats = kernel.basicStats(rinUnit(), standard)
    near(Math.round(stats.SPD * 1000) / 1000, 131.632)
    expect(stats.CR).toBeCloseTo(0.05 + 0.18 + 0.324 + 12 * 0.02916, 4)
  })

  it('a short run with a stand-in Archer: every action prices, the Joint Follow-Up deals both halves', () => {
    const archerKit: Kit = {
      characterId: '1015',
      path: 'Hunt',
      element: 'Quantum',
      maxEnergy: 0,
      create: (battle, self) => ({
        actions: {
          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 2,
            use: () =>
              battle.performAction(self.key, 'skill', 'skill', () => {
                battle.spendSkillPoints(2, self.key)
                battle.attack({ attacker: self.key, ability: 'SKILL', parts: [{ shape: 'single', scaling: 3.6, hit: 0, toughness: 60 }] })
              }),
          },
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () =>
              battle.performAction(self.key, 'basic', 'basic', () => {
                battle.gainSkillPoints(1, self.key)
                battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
              }),
          },
        },
        attackerState: () => ({}),
        teammateState: () => ({}),
      }),
    }
    const member = (key: string, kit: Kit, u: KernelUnit, baseSpd: number): MemberSetup => ({
      key,
      kit,
      eidolon: u.eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: 100_000, def: 1000, baseSpd },
      kernel: { unit: u, build },
    })
    const rin = member('rin', RinTohsaka, rinUnit(), 134)
    rin.equipment = resolveEquipment(rinUnit(), build, createRegistry([FlickeringStars, GeniusOfBrilliantStars, TengokuLivestream]))
    const battle = new Battle({
      members: [rin, member('archer', archerKit, archerUnit, 120)],
      policy: [
        { unit: 'rin', use: 'ultimate', when: [] },
        { unit: 'rin', use: 'skill', when: [] },
        { unit: 'rin', use: 'basic', when: [] },
        { unit: 'archer', use: 'skill', when: [] },
        { unit: 'archer', use: 'basic', when: [] },
      ],
      profile: loadEnemyProfile('generic-moc'),
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 5,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel,
    })
    const joints: number[] = []
    const names = new Set<string>()
    let archerJoint = 0
    battle.timeline.bus.on('actionUsed', (a) => {
      names.add(a.action)
      if (a.action === 'joint_attack') joints.push(a.damage)
    })
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.attacker === 'archer' && d.ability === 'UNIQUE') archerJoint += d.damage
    })
    const result = battle.run()
    expect([...names]).toEqual(expect.arrayContaining(['enhanced_skill', 'ultimate', 'joint_attack']))
    expect(joints.length).toBeGreaterThan(0)
    expect(joints.every((d) => d > 0)).toBe(true)
    expect(archerJoint).toBeGreaterThan(0)
    expect(result.damageByCycle.reduce((a, b) => a + b, 0)).toBeGreaterThan(0)
  })
})
