import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ResolutionShinesAsPearlsOfSweat } from '../../equipment/resolutionShinesAsPearlsOfSweat'
import { Acheron } from '../../kits/acheron'
import { Pela, pelaScalings } from '../../kits/pela'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { ScenarioFile } from '../../scenario/types'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelTeammate, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Pela (1106) through the real kernel: every hit the battle records equals Fribbels' number for a request written here by
 * hand from the in-game text. Her light cone is Resolution Shines As Pearls of Sweat (21015).
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.EHR,
  feet: Stats.SPD,
  planarSphere: Stats.Ice_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 8, [Stats.CD]: 8, [Stats.EHR]: 6 },
}
const profile = loadEnemyProfile('generic-moc')
const pelaUnit = (eidolon: number, superimposition = 5): KernelUnit => ({ characterId: '1106', lightConeId: '21015', eidolon, superimposition })
const acheronUnit: KernelUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }

const enemyOf = (count: number) => ({
  count,
  level: profile.level,
  maxToughness: profile.toughness,
  resistance: profile.res,
  elementalWeak: true,
  weaknessBroken: false,
})

interface State {
  debuffed?: boolean
  exposed?: boolean
  iceRes?: boolean
  ensnared?: boolean
  injected?: InjectedBuff[]
}

const pelaRequest = (eidolon: number, st: State = {}, count = 1, superimposition = 5): DamageRequest => ({
  attacker: {
    ...pelaUnit(eidolon, superimposition),
    characterConditionals: {
      teamEhrBuff: true,
      enemyDebuffed: st.debuffed ?? false,
      skillRemovedBuff: false,
      ultDefPenDebuff: st.exposed ?? false,
      e4SkillResShred: st.iceRes ?? false,
    },
    lightConeConditionals: { targetEnsnared: st.ensnared ?? false },
  },
  teammates: [],
  build,
  ...(st.injected && { injectedBuffs: st.injected }),
  enemy: enemyOf(count),
})

/** Acheron attacking next to Pela. */
const acheronRequest = (eidolon: number, st: State = {}, count = 1, superimposition = 5): DamageRequest => ({
  // Acheron's own switches as her kit sets them on a debuffed enemy with no Thunder Core.
  attacker: {
    ...acheronUnit,
    characterConditionals: {
      crimsonKnotStacks: 0,
      stygianResurgeHitsOnTarget: 0,
      thunderCoreStacks: 0,
      nihilityTeammatesBuff: true,
      e1EnemyDebuffed: true,
      e4UltVulnerability: true,
      e6UltBuffs: true,
    },
    lightConeConditionals: { emptyBubblesDebuff: true },
  },
  teammates: [{
    ...pelaUnit(eidolon, superimposition),
    characterConditionals: { teamEhrBuff: true, ultDefPenDebuff: st.exposed ?? false, e4SkillResShred: st.iceRes ?? false },
    lightConeConditionals: { targetEnsnared: st.ensnared ?? false },
  } as KernelTeammate],
  build,
  ...(st.injected && { injectedBuffs: st.injected }),
  enemy: enemyOf(count),
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hitsOf = (request: DamageRequest, ability: string) => kernel.actionDamage(request).hits[ability]!
const defPen = (value: number): InjectedBuff => ({ stat: 'DEF_PEN', value, target: 'team' })

const pelaMember = (eidolon: number, superimposition = 5, lightCone = true): MemberSetup => ({
  key: 'pela',
  kit: Pela,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
  kernel: { unit: pelaUnit(eidolon, superimposition), build },
  ...(lightCone && { equipment: { lightCone: ResolutionShinesAsPearlsOfSweat, sets: [] } }),
})
const acheronMember: MemberSetup = {
  key: 'acheron',
  kit: Acheron,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
  kernel: { unit: acheronUnit, build },
}

function battleOf(members: MemberSetup[], enemyCount = 1, techniques = false) {
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  for (const m of members) battle.member(m.key).instance.onBattleStart?.({ techniques })
  const use = (key: string, action: string) => battle.member(key).instance.actions[action]!.use()
  const ult = () => {
    battle.party.setEnergy('pela', 110)
    use('pela', 'ultimate')
  }
  const calls = (attacker: string, ability: string, enemy = battle.primary) =>
    dealt.filter((d) => d.attacker === attacker && d.ability === ability && d.enemy === enemy)
  return { battle, dealt, use, ult, calls }
}

describe('Pela through the real kernel: every hit equals Fribbels\' for the same state, at every eidolon', () => {
  for (let eidolon = 0; eidolon <= 6; eidolon++) {
    it(`E${eidolon}: Basic ATK on a clean enemy, Skill and Ultimate with her debuffs, E6's Additional DMG`, () => {
      const s = pelaScalings(eidolon)
      const t = battleOf([pelaMember(eidolon)])
      const e6 = eidolon >= 6

      t.use('pela', 'basic')
      // The light cone's Ensnared is up for the very hit that applies it; Bash's "debuffed enemy" is read before that.
      const basic = hitsOf(pelaRequest(eidolon, { ensnared: true }), 'BASIC')
      expect(basic).toHaveLength(1)
      expect(basic[0]!.scaling).toBeCloseTo(s.basic, 12)
      expect(t.calls('pela', 'BASIC')[0]!.damage).toBeCloseTo(basic[0]!.damage, 6)
      // E6 follows on a debuffed enemy.
      const ensnared = { debuffed: true, ensnared: true }
      expect(t.calls('pela', 'BASIC')).toHaveLength(e6 ? 2 : 1)
      if (e6) expect(t.calls('pela', 'BASIC')[1]!.damage).toBeCloseTo(hitsOf(pelaRequest(eidolon, ensnared), 'BASIC')[1]!.damage, 6)

      t.use('pela', 'skill')
      const skillState = { ...ensnared, iceRes: eidolon >= 4 }
      const skill = hitsOf(pelaRequest(eidolon, skillState), 'SKILL')
      expect(skill).toHaveLength(e6 ? 2 : 1)
      expect(skill[0]!.scaling).toBeCloseTo(s.skill, 12)
      expect(t.calls('pela', 'SKILL').map((d) => d.damage)).toEqual(skill.map((h) => expect.closeTo(h.damage, 6)))

      t.ult()
      const ultState = { ...skillState, exposed: true }
      const ult = hitsOf(pelaRequest(eidolon, ultState), 'ULT')
      expect(ult[0]!.scaling).toBeCloseTo(s.ult, 12)
      expect(t.calls('pela', 'ULT').map((d) => d.damage)).toEqual(ult.map((h) => expect.closeTo(h.damage, 6)))
    })
  }

  it('Exposed is on for the Ultimate\'s own hit, on each of 3 enemies', () => {
    const t = battleOf([pelaMember(0)], 3)
    t.ult()
    const on = hitsOf(pelaRequest(0, { debuffed: true, exposed: true, ensnared: true }, 3), 'ULT')[0]!.damage
    const off = hitsOf(pelaRequest(0, { debuffed: true, ensnared: true }, 3), 'ULT')[0]!.damage
    expect(on).toBeGreaterThan(off)
    for (const enemy of t.battle.enemies.ids) expect(t.calls('pela', 'ULT', enemy)[0]!.damage).toBeCloseTo(on, 6)
  })
})

describe('Pela through the real kernel: DEF reduction is one sum, as Fribbels has it', () => {
  it('Exposed is exactly an injected DEF_PEN of 40% (42% at E5)', () => {
    for (const [eidolon, value] of [[0, 0.4], [5, 0.42]] as const) {
      expect(hitsOf(pelaRequest(eidolon, { exposed: true }), 'BASIC')[0]!.damage)
        .toBeCloseTo(hitsOf(pelaRequest(eidolon, { injected: [defPen(value)] }), 'BASIC')[0]!.damage, 6)
    }
  })

  it('the light cone is an added DEF_PEN of 12 to 16% by superimposition', () => {
    for (let s = 1; s <= 5; s++) {
      const value = 0.11 + 0.01 * s
      expect(hitsOf(acheronRequest(0, { ensnared: true }, 1, s), 'BASIC')[0]!.damage, `S${s}`)
        .toBeCloseTo(hitsOf(acheronRequest(0, { injected: [defPen(value)] }, 1, s), 'BASIC')[0]!.damage, 6)
    }
  })

  it('Technique, Exposed and Ensnared together price as 20 + 40 + 16 = 76% DEF', () => {
    const t = battleOf([pelaMember(0), acheronMember], 1, true)
    t.ult()
    t.use('acheron', 'basic')
    const expected = hitsOf(acheronRequest(0, { injected: [defPen(0.76)] }), 'BASIC')[0]!.damage
    expect(t.calls('acheron', 'BASIC')[0]!.damage).toBeCloseTo(expected, 6)
  })

  it('a lower Ultimate level: -2% injected on Fribbels\' 42% equals Fribbels\' 40%', () => {
    expect(hitsOf(acheronRequest(5, { exposed: true, injected: [defPen(-0.02)] }), 'BASIC')[0]!.damage)
      .toBeCloseTo(hitsOf(acheronRequest(5, { injected: [defPen(0.4)] }), 'BASIC')[0]!.damage, 6)
  })

  it('taking 20% DMG back from a switched-on Bash leaves the hit without it (a locked Bash trace)', () => {
    const without = hitsOf(pelaRequest(0, { debuffed: true, injected: [{ stat: 'DMG_PERCENT', value: -0.2, target: 'self' }] }), 'BASIC')[0]!.damage
    expect(without).toBeCloseTo(hitsOf(pelaRequest(0), 'BASIC')[0]!.damage, 6)
  })
})

describe('Pela and Acheron in one battle', () => {
  it('her Ultimate, light cone and E4 give Acheron Slashed Dream and reach Acheron\'s hits', () => {
    const t = battleOf([pelaMember(4), acheronMember], 3)
    const dream = () => t.battle.member('acheron').instance.quantities!.slashed_dream!() as number
    // Red Oni (5).
    expect(dream()).toBe(5)

    t.use('pela', 'basic') // Ensnared
    expect(dream()).toBe(6)
    t.use('pela', 'skill') // E4 Ice RES
    expect(dream()).toBe(7)
    t.ult() // Exposed
    expect(dream()).toBe(8)

    t.use('acheron', 'basic')
    // Acheron aims at her knots (the primary): Exposed and Ensnared on it; Ice RES does nothing for Lightning.
    const hit = t.calls('acheron', 'BASIC')[0]!.damage
    expect(hit).toBeCloseTo(hitsOf(acheronRequest(4, { exposed: true, iceRes: true, ensnared: true }, 3), 'BASIC')[0]!.damage, 6)
    expect(hit).toBeGreaterThan(hitsOf(acheronRequest(4, {}, 3), 'BASIC')[0]!.damage)
    // Her Basic ATK inflicts Mirage Fizzle only with her light cone module, which is not worn here.
    expect(dream()).toBe(8)
  })

  it('a scenario with both on standard relics runs, and Acheron\'s Ultimate fires', () => {
    const scenario = parseScenario({
      format: 'nousr-scenario', version: 1, game_version: '4.7',
      battle: { mode: 'moc', cycles: 3, period: null },
      enemies: { profile: 'generic-moc', counts: [1, 3, 5] },
      teams: [{
        id: 'pair',
        members: [
          { key: 'acheron', character: '1308', eidolon: 0, light_cone: { id: '23024', superimposition: 1 }, relics: 'standard' },
          { key: 'pela', character: '1106', eidolon: 6, light_cone: { id: '21015', superimposition: 5 }, relics: 'standard' },
        ],
        policy: [
          { unit: 'acheron', use: 'ultimate' },
          { unit: 'pela', use: 'ultimate' },
          { unit: 'acheron', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
          { unit: 'acheron', use: 'basic' },
          { unit: 'pela', use: 'skill', when: [{ what: 'team.skill_points', min: 3 }] },
          { unit: 'pela', use: 'basic' },
        ],
      }],
    } satisfies ScenarioFile)
    const runs = runScenario(scenario, { kernel })
    for (const run of runs) {
      expect(run.warnings).toEqual([])
      expect(run.result.damageByMember.pela).toBeGreaterThan(0)
      expect(run.result.actions.some((a) => a.actor === 'acheron' && a.kind === 'ultimate')).toBe(true)
      expect(run.result.actions.some((a) => a.actor === 'pela' && a.kind === 'ultimate')).toBe(true)
    }
    console.log(runs.map((r) => `${r.enemyCount}: total ${Math.round(r.result.totalDamage)}, pela ${Math.round(r.result.damageByMember.pela!)}`).join('; '))
  })
})
