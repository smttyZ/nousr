import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { Rule } from '../../scenario/types'
import { loadEnemyProfile } from '../../enemy/profile'
import { CelestialDifferentiator, CRIT_RATE, SET_NAME } from '../../equipment/celestialDifferentiator'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { InTheNight } from '../../equipment/inTheNight'
import { RutilantArena } from '../../equipment/rutilantArena'
import { Seele, seeleScalings } from '../../kits/seele'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Seele (Nova Flare) through the real kernel, with In the Night and Celestial Differentiator priced once each. */
const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
let build: KernelBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('1102', 1), { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
})

function unit(eidolon: number) {
  return { characterId: '1102b1', lightConeId: '23001', eidolon, superimposition: 1 }
}

interface Ask {
  eidolon?: number
  conditionals?: Record<string, number | boolean>
  lightCone?: Record<string, number | boolean>
  sets?: Record<string, number | boolean>
  injected?: InjectedBuff[]
  build?: KernelBuild
}

const request = (o: Ask = {}): DamageRequest => ({
  attacker: {
    ...unit(o.eidolon ?? 0),
    characterConditionals: { buffedState: false, speedBoostStacks: 0, dmgBoostStacks: 0, e1EnemyHp80CrBoost: false, e6UltTargetDebuff: false, ...o.conditionals },
    ...(o.lightCone && { lightConeConditionals: o.lightCone }),
  },
  teammates: [],
  build: o.build ?? build,
  ...(o.sets && { setConditionals: o.sets }),
  ...(o.injected && { injectedBuffs: o.injected }),
  enemy: { count: 1, level: profile.level, maxToughness: 10_000, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

const damage = (o: Ask, ability: string) => kernel.actionDamage(request(o)).hits[ability]![0]!.damage

describe('Seele: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 3, 5]) {
    it(`E${eidolon}: BASIC, SKILL and ULT multiples`, () => {
      const hits = kernel.actionDamage(request({ eidolon })).hits
      const s = seeleScalings(eidolon)
      expect(hits.BASIC![0]!.scaling).toBeCloseTo(s.basic, 12)
      expect(hits.SKILL![0]!.scaling).toBeCloseTo(s.skill, 12)
      expect(hits.ULT![0]!.scaling).toBeCloseTo(s.ult, 12)
    })
  }

  it('Amplification is DMG +80% and Quantum RES PEN, and the locked trace cancels exactly the RES PEN', () => {
    const off = damage({}, 'SKILL')
    const on = damage({ conditionals: { buffedState: true } }, 'SKILL')
    const noPen = damage({ conditionals: { buffedState: true }, injected: [{ stat: 'RES_PEN', value: -0.25, target: 'self' }] }, 'SKILL')
    expect(noPen).toBeCloseTo(damage({ injected: [{ stat: 'DMG_PERCENT', value: 0.8, target: 'self' }] }, 'SKILL'), 4)
    expect(on).toBeGreaterThan(noPen)
    expect(noPen).toBeGreaterThan(off)
  })

  it('Fribbels\' Skill SPD stacks reach the SPD stat', () => {
    const spd = (n: number) => kernel.actionDamage(request({ eidolon: 2, conditionals: { speedBoostStacks: n } })).stats.SPD
    expect(spd(2) - spd(0)).toBeCloseTo(0.5 * 115, 6)
  })
})

describe('In the Night, priced once', () => {
  it('gives Skill DMG +6% and Ultimate CRIT DMG +12% per 10 SPD over 100', () => {
    const on: Ask = { lightCone: {} }
    const off: Ask = { lightCone: { spdScalingBuffs: false } }
    const stacks = Math.floor((kernel.actionDamage(request()).stats.SPD - 100) / 10)
    expect(stacks).toBeGreaterThan(0)
    expect(stacks).toBeLessThanOrEqual(6)
    expect(damage(on, 'SKILL')).toBeCloseTo(damage({ ...off, injected: [{ stat: 'DMG_PERCENT', value: 0.06 * stacks, target: 'self' }] }, 'SKILL'), 4)
    expect(damage(on, 'ULT')).toBeCloseTo(damage({ ...off, injected: [{ stat: 'CRIT_DMG', value: 0.12 * stacks, target: 'self' }] }, 'ULT'), 4)
  })
})

describe('Celestial Differentiator, priced once', () => {
  it('Fribbels\' switch stays off and the injected CRIT Rate is exactly 60%', () => {
    const worn = (): KernelBuild => ({ ...build, ornamentSet: Sets.CelestialDifferentiator })
    const base = kernel.actionDamage(request({ build: worn(), sets: { [SET_NAME]: false } }))
    const given = kernel.actionDamage(request({ build: worn(), sets: { [SET_NAME]: false }, injected: [{ stat: 'CRIT_RATE', value: CRIT_RATE, target: 'self' }] }))
    expect(given.stats.CR - base.stats.CR).toBeCloseTo(0.6, 9)
    expect(given.hits.SKILL![0]!.damage).toBeGreaterThan(base.hits.SKILL![0]!.damage)
  })

  it('in a battle it is up for the first attack only', () => {
    const b: KernelBuild = { ...build, ornamentSet: Sets.CelestialDifferentiator, substatRolls: { [Stats.CD]: 12, [Stats.CR]: 8, [Stats.ATK_P]: 4 } }
    const battle = new Battle({
      members: [seele(0, b, CelestialDifferentiator)],
      policy: [],
      profile: { ...profile, hp: 1e12 },
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 1,
      start: { energy: 0, skillPoints: 5, techniques: false },
      kernel,
    })
    const actions = battle.member('se').instance.actions
    const without = kernel.actionDamage(request({ build: b, sets: { [SET_NAME]: false } })).stats
    expect(without.CD).toBeGreaterThanOrEqual(1.2)
    const seen: number[] = []
    battle.timeline.bus.on('damageDealt', () => seen.push(battle.combatStats('se').CR))
    actions.basic!.use()
    actions.basic!.use()
    expect(seen[0]! - seen[1]!).toBeCloseTo(0.6, 9)
    expect(seen[1]!).toBeCloseTo(without.CR, 9)
  })
})

function seele(eidolon: number, b: KernelBuild = build, ornament = RutilantArena): MemberSetup {
  const stats = kernel.basicStats(unit(eidolon), b)
  return {
    key: 'se',
    kit: Seele,
    eidolon,
    affinitiveEidolon: false,
    // Alone on the field, so that the enemies' attacks cannot down her in the middle of the run.
    stats: { maxHp: 1e9, def: stats.DEF, baseSpd: 115 },
    kernel: { unit: unit(eidolon), build: b },
    equipment: { lightCone: InTheNight, sets: [{ module: GeniusOfBrilliantStars, pieces: 4 }, { module: ornament, pieces: 2 }] },
  }
}

describe('Seele through the real kernel', () => {
  const policy: Rule[] = [
    { unit: 'se', use: 'ultimate', when: [] },
    { unit: 'se', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
    { unit: 'se', use: 'basic', when: [] },
  ]
  for (const enemyCount of [1, 3, 5]) {
    for (const eidolon of [0, 6]) {
      it(`runs ${enemyCount} enemies at E${eidolon} with the Technique on`, () => {
        const battle = new Battle({
          members: [seele(eidolon)],
          policy,
          profile: { ...profile, hp: 100_000 },
          enemyCount,
          weaknesses: 'all',
          cycles: 5,
          start: { energy: 1, skillPoints: 3, techniques: true },
          kernel,
        })
        const names: string[] = []
        battle.timeline.bus.on('actionUsed', (a) => names.push(a.action))
        const result = battle.run()
        expect(Number.isFinite(result.totalDamage)).toBe(true)
        expect(result.totalDamage).toBeGreaterThan(0)
        expect(names).toContain('ultimate')
        expect(names).toContain('talent_skill')
      })
    }
  }

  it('the shipped standard build loads, passes its SPD target and prices', () => {
    const file = loadStandardBuild('1102', 1)
    expect(file.name).toBe('Seele')
    expect(kernel.basicStats(unit(0), build).SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
  })
})
