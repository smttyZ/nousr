import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { TheAshblazingGrandDuke } from '../../equipment/ashblazingGrandDuke'
import { DuranDynastyOfRunningWolves } from '../../equipment/duranDynastyOfRunningWolves'
import { TheBirthOfTheSelf } from '../../equipment/theBirthOfTheSelf'
import { Herta } from '../../kits/herta'
import { loadStandardBuild } from '../../standard/load'
import { resolveStandardBuild } from '../../standard/resolve'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Herta (1013), The Birth of the Self and Space Sealing Station through the real kernel. */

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
const unit = (eidolon: number, lightConeId = '21006', superimposition = 1): KernelUnit => ({ characterId: '1013', lightConeId, eidolon, superimposition })

interface State {
  eidolon?: number
  superimposition?: number
  spins?: number
  technique?: boolean
  frozen?: boolean
  stacks?: number
  e6?: boolean
  high?: boolean
  low?: boolean
  cone?: boolean
  injected?: InjectedBuff[]
  relics?: KernelBuild
}

const request = (state: State = {}): DamageRequest => ({
  attacker: {
    ...unit(state.eidolon ?? 0, '21006', state.superimposition ?? 1),
    characterConditionals: {
      fuaStacks: state.spins ?? 1,
      techniqueBuff: state.technique ?? false,
      targetFrozen: state.frozen ?? false,
      e2TalentCritStacks: state.stacks ?? 0,
      e6UltAtkBuff: state.e6 ?? false,
      enemyHpGte50: state.high ?? false,
      enemyHpLte50: state.low ?? false,
    },
    lightConeConditionals: { enemyHp50FuaBuff: state.cone ?? false },
  },
  teammates: [],
  build: state.relics ?? build,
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

describe('Herta\'s Fribbels hits and switches are the in-game text', () => {
  it('multiples at E0, E3 and E5; the E1 hit is 40% and only at 50% HP or less', () => {
    for (const [eidolon, basic, skill, ult, fua] of [[0, 1, 1, 2, 0.4], [3, 1.1, 1.1, 2, 0.4], [5, 1.1, 1.1, 2.16, 0.43]] as const) {
      expect(hit(request({ eidolon }), 'BASIC').scaling).toBeCloseTo(basic)
      expect(hit(request({ eidolon }), 'SKILL').scaling).toBeCloseTo(skill)
      expect(hit(request({ eidolon }), 'ULT').scaling).toBeCloseTo(ult)
      expect(hit(request({ eidolon }), 'FUA').scaling).toBeCloseTo(fua)
    }
    expect(kernel.actionDamage(request({ eidolon: 1 })).hits.BASIC).toHaveLength(1)
    expect(kernel.actionDamage(request({ low: true })).hits.BASIC).toHaveLength(1)
    const two = kernel.actionDamage(request({ eidolon: 1, low: true })).hits.BASIC!
    expect(two.map((h) => h.scaling)).toEqual([1, 0.4].map((n) => expect.closeTo(n)))
  })

  it('Skill +20% and B1 +25% at 50% HP or more, B3 +20% Ultimate on Frozen', () => {
    expect(damage(request({ high: true }), 'SKILL')).toBeCloseTo(damage(request({ injected: [buff('DMG_PERCENT', 0.45, { damageType: 'SKILL' })] }), 'SKILL'), 6)
    // What the kit takes back when B1 is locked leaves the Talent's own 20%.
    expect(damage(request({ high: true, injected: [buff('DMG_PERCENT', -0.25, { damageType: 'SKILL' })] }), 'SKILL'))
      .toBeCloseTo(damage(request({ injected: [buff('DMG_PERCENT', 0.2, { damageType: 'SKILL' })] }), 'SKILL'), 6)
    expect(damage(request({ frozen: true }), 'ULT')).toBeCloseTo(damage(request({ injected: [buff('DMG_PERCENT', 0.2, { damageType: 'ULT' })] }), 'ULT'), 6)
  })

  it('Technique ATK +40%, E2 CRIT Rate +3% per stack, E4 Talent DMG +10%, E6 ATK +25%', () => {
    expect(stats(request({ technique: true })).ATK).toBeCloseTo(stats(request({ injected: [buff('ATK_PERCENT', 0.4)] })).ATK, 6)
    expect(stats(request({ eidolon: 2, stacks: 5 })).CR - stats(request({ eidolon: 2 })).CR).toBeCloseTo(0.15, 6)
    expect(stats(request({ eidolon: 6, e6: true })).ATK).toBeCloseTo(stats(request({ eidolon: 6, injected: [buff('ATK_PERCENT', 0.25)] })).ATK, 6)
    // E4 is always on at E4: the same E3-level multiple, 10% more.
    const e3 = damage(request({ eidolon: 3, injected: [buff('DMG_PERCENT', 0.1, { damageType: 'FUA' })] }), 'FUA')
    expect(damage(request({ eidolon: 4 }), 'FUA')).toBeCloseTo(e3, 6)
  })
})

describe('The Birth of the Self (21006) on the real kernel', () => {
  it('Follow-Up DMG +24% (48% at S5) always, and as much again against 50% HP or less', () => {
    for (const [s, value] of [[1, 0.24], [5, 0.48]] as const) {
      const none = request({ superimposition: s })
      const without = { ...none, attacker: { ...none.attacker, lightConeId: '21018', lightConeConditionals: {} } }
      const first = { ...without, injectedBuffs: [buff('DMG_PERCENT', value, { damageType: 'FUA' })] }
      // The other cone has other base stats: compare the ratios.
      const base = damage(none, 'FUA') / damage(none, 'BASIC')
      expect(base / (damage(first, 'FUA') / damage(first, 'BASIC'))).toBeCloseTo(1, 6)
      const second = request({ superimposition: s, injected: [buff('DMG_PERCENT', value, { damageType: 'FUA' })] })
      expect(damage(request({ superimposition: s, cone: true }), 'FUA')).toBeCloseTo(damage(second, 'FUA'), 6)
      expect(damage(request({ superimposition: s, cone: true }), 'BASIC')).toBeCloseTo(damage(none, 'BASIC'), 6)
    }
  })
})

describe('Space Sealing Station (301) on the real kernel', () => {
  it('ATK +12%, and 12% more from 120 SPD', () => {
    const atk = (relics: KernelBuild, injected: InjectedBuff[] = []) => stats(request({ relics, injected })).ATK
    const slow: KernelBuild = { ...build, ornamentSet: Sets.SpaceSealingStation }
    const fast: KernelBuild = { ...slow, feet: Stats.SPD }
    for (const [relics, bonus] of [[slow, 0.12], [fast, 0.24]] as const) {
      const bare = { ...relics, ornamentSet: '' }
      expect(atk(relics)).toBeCloseTo(atk(bare, [buff('ATK_PERCENT', bonus)]), 2)
    }
    expect(stats(request({ relics: slow })).SPD).toBeLessThan(120)
    expect(stats(request({ relics: fast })).SPD).toBeGreaterThanOrEqual(120)
  })
})

function battleOf(eidolon: number, enemies: 1 | 3 | 5, relics: KernelBuild) {
  const member: MemberSetup = {
    key: 'herta',
    kit: Herta,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: unit(eidolon), build: relics },
    equipment: { lightCone: TheBirthOfTheSelf, sets: [{ module: TheAshblazingGrandDuke, pieces: 4 }, { module: DuranDynastyOfRunningWolves, pieces: 2 }] },
  }
  const battle = new Battle({
    members: [member],
    policy: [
      { unit: 'herta', use: 'ultimate', when: [] },
      { unit: 'herta', use: 'skill', when: [] },
      { unit: 'herta', use: 'basic', when: [] },
    ],
    // Low HP: alone she brings the enemies to 50% within the run.
    profile: { ...profile, hp: 20_000 },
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

describe('Herta in a battle with the real kernel', () => {
  it('runs with 1, 3 and 5 enemies, with one spin per enemy', () => {
    const relics = resolveStandardBuild(loadStandardBuild('1013', 0)).build
    for (const eidolon of [0, 6]) {
      for (const enemies of [1, 3, 5] as const) {
        const t = battleOf(eidolon, enemies, relics)
        const result = t.battle.run()
        const of = (ability: string) => t.dealt.filter((d) => d.attacker === 'herta' && d.ability === ability)
        expect(of('SKILL').length).toBeGreaterThan(0)
        expect(of('ULT').length).toBeGreaterThan(0)
        expect(of('FUA'), `${eidolon} ${enemies}`).toHaveLength(enemies * enemies)
        for (const d of t.dealt) expect(d.damage).toBeGreaterThan(0)
        expect(Number.isFinite(result.totalDamage)).toBe(true)
      }
    }
  })
})

describe('draft standard build', () => {
  it('loads, solves its SPD target and Fribbels takes it', () => {
    const resolved = resolveStandardBuild(loadStandardBuild('1013', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(resolved.report.spd!.missedBy).toBeUndefined()
    expect(resolved.report.spd!.outOfCombat).toBeGreaterThanOrEqual(133.34)
    expect(kernel.basicStats(unit(0), resolved.build).ATK).toBeGreaterThan(2000)
  })
})
