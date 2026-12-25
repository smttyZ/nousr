import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { TheAshblazingGrandDuke } from '../../equipment/ashblazingGrandDuke'
import { DuranDynastyOfRunningWolves } from '../../equipment/duranDynastyOfRunningWolves'
import { NightOnTheMilkyWay } from '../../equipment/nightOnTheMilkyWay'
import { Himeko } from '../../kits/himeko'
import { loadStandardBuild } from '../../standard/load'
import { resolveStandardBuild } from '../../standard/resolve'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Himeko (1003) and Night on the Milky Way through the real kernel: each switch against the in-game text as an injected buff. */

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
const unit = (eidolon: number, lightConeId = '23000', superimposition = 1): KernelUnit => ({ characterId: '1003', lightConeId, eidolon, superimposition })

interface State {
  eidolon?: number
  superimposition?: number
  burned?: boolean
  hp80?: boolean
  e1?: boolean
  e2?: boolean
  cone?: { enemyCountAtkBuff: boolean, enemyWeaknessBreakDmgBuff: boolean }
  injected?: InjectedBuff[]
  count?: 1 | 3 | 5
}

const request = (state: State = {}): DamageRequest => ({
  attacker: {
    ...unit(state.eidolon ?? 0, '23000', state.superimposition ?? 1),
    characterConditionals: {
      targetBurned: state.burned ?? false,
      selfCurrentHp80Percent: state.hp80 ?? false,
      e1TalentSpdBuff: state.e1 ?? false,
      e2EnemyHp50DmgBoost: state.e2 ?? false,
      e6UltExtraHits: 0,
    },
    lightConeConditionals: state.cone ?? { enemyCountAtkBuff: false, enemyWeaknessBreakDmgBuff: false },
  },
  teammates: [],
  build,
  injectedBuffs: state.injected ?? [],
  enemy: { ...enemy, count: state.count ?? 3 },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const damage = (r: DamageRequest, ability: string) => hit(r, ability).damage
const stats = (r: DamageRequest) => kernel.actionDamage(r).stats
const buff = (stat: InjectedBuff['stat'], value: number, extra: Partial<InjectedBuff> = {}): InjectedBuff => ({ stat, value, target: 'self', ...extra })

describe('Himeko\'s Fribbels hits and switches are the in-game text', () => {
  it('multiples at E0, E3 and E5 (the Ultimate without E6 hits)', () => {
    for (const [eidolon, basic, skill, ult, fua] of [[0, 1, 2, 2.3, 1.4], [3, 1.1, 2.2, 2.3, 1.4], [5, 1.1, 2.2, 2.484, 1.54], [6, 1.1, 2.2, 2.484, 1.54]] as const) {
      expect(hit(request({ eidolon }), 'BASIC').scaling).toBeCloseTo(basic)
      expect(hit(request({ eidolon }), 'SKILL').scaling).toBeCloseTo(skill)
      expect(hit(request({ eidolon }), 'ULT').scaling).toBeCloseTo(ult)
      expect(hit(request({ eidolon }), 'FUA').scaling).toBeCloseTo(fua)
    }
  })

  it('B2 is +20% Skill DMG, B3 +15% CRIT Rate, E2 +15% DMG, E1 SPD +20%', () => {
    expect(damage(request({ burned: true }), 'SKILL')).toBeCloseTo(damage(request({ injected: [buff('DMG_PERCENT', 0.2, { damageType: 'SKILL' })] }), 'SKILL'), 6)
    expect(damage(request({ burned: true }), 'BASIC')).toBeCloseTo(damage(request(), 'BASIC'), 6)
    expect(stats(request({ hp80: true })).CR - stats(request()).CR).toBeCloseTo(0.15, 6)
    expect(damage(request({ eidolon: 2, e2: true }), 'ULT')).toBeCloseTo(damage(request({ eidolon: 2, injected: [buff('DMG_PERCENT', 0.15)] }), 'ULT'), 6)
    expect(stats(request({ eidolon: 1, e1: true })).SPD).toBeGreaterThan(stats(request({ eidolon: 1 })).SPD)
  })
})

describe('Night on the Milky Way (23000) on the real kernel', () => {
  it('ATK +9% (15% at S5) per enemy on the field, DMG +30% (50%) after a break', () => {
    for (const [s, atk, dmg] of [[1, 0.09, 0.3], [5, 0.15, 0.5]] as const) {
      for (const count of [1, 3, 5] as const) {
        const on = request({ superimposition: s, count, cone: { enemyCountAtkBuff: true, enemyWeaknessBreakDmgBuff: false } })
        const text = request({ superimposition: s, count, injected: [buff('ATK_PERCENT', atk * count)] })
        expect(stats(on).ATK).toBeCloseTo(stats(text).ATK, 6)
      }
      const broke = request({ superimposition: s, cone: { enemyCountAtkBuff: false, enemyWeaknessBreakDmgBuff: true } })
      const text = request({ superimposition: s, injected: [buff('DMG_PERCENT', dmg)] })
      expect(damage(broke, 'ULT')).toBeCloseTo(damage(text, 'ULT'), 6)
    }
  })
})

function battleOf(eidolon: number, enemies: 1 | 3 | 5, relics: KernelBuild) {
  const member: MemberSetup = {
    key: 'himeko',
    kit: Himeko,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 96 },
    kernel: { unit: unit(eidolon), build: relics },
    equipment: { lightCone: NightOnTheMilkyWay, sets: [{ module: TheAshblazingGrandDuke, pieces: 4 }, { module: DuranDynastyOfRunningWolves, pieces: 2 }] },
  }
  const battle = new Battle({
    members: [member],
    policy: [
      { unit: 'himeko', use: 'ultimate', when: [] },
      { unit: 'himeko', use: 'skill', when: [] },
      { unit: 'himeko', use: 'basic', when: [] },
    ],
    // Alone she rarely breaks a 480 bar; a thin one shows the Follow-Up.
    profile: { ...profile, toughness: 90 },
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

describe('Himeko in a battle with the real kernel', () => {
  it('runs with 1, 3 and 5 enemies: Skill, Ultimate, Follow-Up and Burn all deal damage', () => {
    const relics = resolveStandardBuild(loadStandardBuild('1003', 0)).build
    for (const eidolon of [0, 6]) {
      for (const enemies of [1, 3, 5] as const) {
        const t = battleOf(eidolon, enemies, relics)
        const result = t.battle.run()
        const of = (ability: string) => t.dealt.filter((d) => d.attacker === 'himeko' && d.ability === ability)
        for (const ability of ['SKILL', 'ULT', 'DOT', 'FUA']) expect(of(ability).length, `${ability} ${eidolon} ${enemies}`).toBeGreaterThan(0)
        for (const d of t.dealt) expect(d.damage).toBeGreaterThan(0)
        expect(Number.isFinite(result.totalDamage)).toBe(true)
      }
    }
  })
})

describe('draft standard build', () => {
  it('loads, solves its SPD target and Fribbels takes it', () => {
    const resolved = resolveStandardBuild(loadStandardBuild('1003', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(resolved.report.spd!.missedBy).toBeUndefined()
    expect(resolved.report.spd!.outOfCombat).toBeGreaterThanOrEqual(133.34)
    expect(kernel.basicStats(unit(0), resolved.build).ATK).toBeGreaterThan(2000)
  })
})
