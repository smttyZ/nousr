import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { RutilantArena } from '../../equipment/rutilantArena'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { TodayIsAnotherPeacefulDay } from '../../equipment/todayIsAnotherPeacefulDay'
import { Qingque } from '../../kits/qingque'
import { loadStandardBuild } from '../../standard/load'
import { resolveStandardBuild } from '../../standard/resolve'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Qingque (1201) and Today Is Another Peaceful Day through the real kernel. */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 4, [Stats.CD]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const enemy = { count: 3 as const, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }
const unit = (eidolon: number, lightConeId = '21034', superimposition = 1): KernelUnit => ({ characterId: '1201', lightConeId, eidolon, superimposition })

interface State {
  eidolon?: number
  superimposition?: number
  hidden?: boolean
  stacks?: number
  cone?: boolean
  injected?: InjectedBuff[]
}

const request = (state: State = {}): DamageRequest => ({
  attacker: {
    ...unit(state.eidolon ?? 0, '21034', state.superimposition ?? 1),
    characterConditionals: {
      basicEnhanced: state.hidden ?? false,
      basicEnhancedSpdBuff: false,
      skillDmgIncreaseStacks: state.stacks ?? 0,
    },
    lightConeConditionals: { maxEnergyDmgBoost: state.cone ?? true },
  },
  teammates: [],
  build,
  injectedBuffs: state.injected ?? [],
  enemy,
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const damage = (r: DamageRequest, ability: string) => hit(r, ability).damage
const stats = (r: DamageRequest) => kernel.actionDamage(r).stats
const buff = (stat: InjectedBuff['stat'], value: number, extra: Partial<InjectedBuff> = {}): InjectedBuff => ({ stat, value, target: 'self', ...extra })

describe('Qingque\'s Fribbels hits and switches are the in-game text', () => {
  it('multiples at E0, E3 and E5, plain and in Hidden Hand; the E4 Follow-Up is the Basic ATK', () => {
    for (const [eidolon, basic, enhanced, ult] of [[0, 1, 2.4, 2], [3, 1, 2.4, 2.16], [5, 1.1, 2.64, 2.16]] as const) {
      expect(hit(request({ eidolon }), 'BASIC').scaling).toBeCloseTo(basic)
      expect(hit(request({ eidolon, hidden: true }), 'BASIC').scaling).toBeCloseTo(enhanced)
      expect(hit(request({ eidolon }), 'ULT').scaling).toBeCloseTo(ult)
    }
    expect(hit(request({ eidolon: 4 }), 'FUA').scaling).toBeCloseTo(1)
    expect(hit(request({ eidolon: 4, hidden: true }), 'FUA').scaling).toBeCloseTo(2.4)
  })

  it('Hidden Hand ATK +72% (79.2% from E3), which the kit takes away for the Follow-Up by asking without it', () => {
    for (const [eidolon, value] of [[0, 0.72], [3, 0.792]] as const) {
      const text = stats(request({ eidolon, injected: [buff('ATK_PERCENT', value)] })).ATK
      expect(stats(request({ eidolon, hidden: true })).ATK).toBeCloseTo(text, 6)
    }
  })

  it('each Skill stack is DMG +38% (40.8% from E5) with B2', () => {
    for (const [eidolon, value] of [[0, 0.38], [5, 0.408]] as const) {
      for (const stacks of [1, 4]) {
        const text = request({ eidolon, injected: [buff('DMG_PERCENT', stacks * value)] })
        expect(damage(request({ eidolon, stacks }), 'BASIC')).toBeCloseTo(damage(text, 'BASIC'), 6)
        expect(damage(request({ eidolon, stacks }), 'ULT')).toBeCloseTo(damage(text, 'ULT'), 6)
      }
    }
  })

  it('E1 is +10% Ultimate DMG', () => {
    const text = request({ injected: [buff('DMG_PERCENT', 0.1, { damageType: 'ULT' })] })
    expect(damage(request({ eidolon: 1 }), 'ULT')).toBeCloseTo(damage(text, 'ULT'), 6)
    expect(damage(request({ eidolon: 1 }), 'BASIC')).toBeCloseTo(damage(request(), 'BASIC'), 6)
  })
})

describe('Today Is Another Peaceful Day (21034) on the real kernel', () => {
  it('DMG +0.2% (0.4% at S5) per point of her 140 Max Energy', () => {
    for (const [s, per] of [[1, 0.002], [5, 0.004]] as const) {
      const text = request({ superimposition: s, cone: false, injected: [buff('DMG_PERCENT', 140 * per)] })
      expect(damage(request({ superimposition: s }), 'ULT')).toBeCloseTo(damage(text, 'ULT'), 6)
    }
  })
})

function battleOf(eidolon: number, enemies: 1 | 3 | 5, relics: KernelBuild, use: 'skill' | 'skill_1') {
  const member: MemberSetup = {
    key: 'qq',
    kit: Qingque,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 98 },
    kernel: { unit: unit(eidolon), build: relics },
    equipment: { lightCone: TodayIsAnotherPeacefulDay, sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: RutilantArena, pieces: 2 }] },
  }
  const battle = new Battle({
    members: [member],
    policy: [
      { unit: 'qq', use: 'ultimate', when: [] },
      { unit: 'qq', use, when: [] },
      { unit: 'qq', use: 'basic', when: [] },
    ],
    profile,
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0.5, skillPoints: 3, techniques: true },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  return { battle, dealt }
}

describe('Qingque in a battle with the real kernel', () => {
  it('runs with 1, 3 and 5 enemies, both ways of using the Skill', () => {
    const relics = resolveStandardBuild(loadStandardBuild('1201', 0)).build
    for (const eidolon of [0, 6]) {
      for (const enemies of [1, 3, 5] as const) {
        for (const use of ['skill', 'skill_1'] as const) {
          const t = battleOf(eidolon, enemies, relics, use)
          const result = t.battle.run()
          const of = (ability: string) => t.dealt.filter((d) => d.attacker === 'qq' && d.ability === ability)
          expect(of('BASIC').length).toBeGreaterThan(0)
          expect(of('ULT').length).toBeGreaterThan(0)
          expect(of('FUA').length > 0).toBe(eidolon === 6)
          for (const d of t.dealt) expect(d.damage).toBeGreaterThan(0)
          expect(Number.isFinite(result.totalDamage)).toBe(true)
        }
      }
    }
  })
})

describe('draft standard build', () => {
  it('loads, solves its SPD target and Fribbels takes it', () => {
    const resolved = resolveStandardBuild(loadStandardBuild('1201', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(resolved.report.spd!.missedBy).toBeUndefined()
    expect(resolved.report.spd!.outOfCombat).toBeGreaterThanOrEqual(133.34)
    expect(kernel.basicStats(unit(0), resolved.build).CR).toBeGreaterThanOrEqual(0.7)
  })
})
