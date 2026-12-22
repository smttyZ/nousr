import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ResolutionShinesAsPearlsOfSweat } from '../../equipment/resolutionShinesAsPearlsOfSweat'
import { TheAshblazingGrandDuke } from '../../equipment/ashblazingGrandDuke'
import { DuranDynastyOfRunningWolves } from '../../equipment/duranDynastyOfRunningWolves'
import { YetHopeIsPriceless } from '../../equipment/yetHopeIsPriceless'
import { Jade } from '../../kits/jade'
import { Pela } from '../../kits/pela'
import { loadStandardBuild } from '../../standard/load'
import { resolveStandardBuild } from '../../standard/resolve'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelTeammate, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Jade (1314) through the real kernel. Each number from Fribbels' Jade switches is checked against the in-game text written out as
 * an injected buff.
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 4, [Stats.CD]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const enemy = { count: 3 as const, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }
const jadeUnit = (eidolon: number, lightConeId = '23028', superimposition = 1): KernelUnit => ({ characterId: '1314', lightConeId, eidolon, superimposition })
const pelaUnit: KernelUnit = { characterId: '1106', lightConeId: '21015', eidolon: 0, superimposition: 5 }

interface State {
  eidolon?: number
  stacks?: number
  enhanced?: boolean
  e1?: boolean
  e2?: boolean
  e4?: boolean
  e6?: boolean
  cone?: Record<string, boolean>
  superimposition?: number
  injected?: InjectedBuff[]
  sets?: Record<string, boolean>
  relics?: KernelBuild
}

function request(state: State = {}): DamageRequest {
  return {
    attacker: {
      ...jadeUnit(state.eidolon ?? 0, '23028', state.superimposition ?? 1),
      characterConditionals: {
        enhancedFollowUp: state.enhanced ?? false,
        pawnedAssetStacks: state.stacks ?? 0,
        e1FuaDmgBoost: state.e1 ?? false,
        e2CrBuff: state.e2 ?? false,
        e4DefShredBuff: state.e4 ?? false,
        e6ResShredBuff: state.e6 ?? false,
      },
      lightConeConditionals: state.cone ?? { fuaDmgBoost: false, ultFuaDefShred: false },
    },
    teammates: [],
    build: state.relics ?? build,
    injectedBuffs: state.injected ?? [],
    ...(state.sets && { setConditionals: state.sets }),
    enemy,
  }
}

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const damage = (r: DamageRequest, ability: string) => hit(r, ability).damage
const stats = (r: DamageRequest) => kernel.actionDamage(r).stats
const buff = (stat: InjectedBuff['stat'], value: number, extra: Partial<InjectedBuff> = {}): InjectedBuff => ({ stat, value, target: 'self', ...extra })

describe('Jade\'s Fribbels switches are the in-game text', () => {
  it('multiples: Basic, Ultimate, Follow-Up, enhanced Follow-Up at E0, E3 and E5', () => {
    for (const [eidolon, basic, ult, fua, more] of [[0, 0.9, 2.4, 1.2, 0.8], [3, 0.9, 2.4, 1.32, 0.8], [5, 0.99, 2.64, 1.32, 0.88]] as const) {
      expect(hit(request({ eidolon }), 'BASIC').scaling).toBeCloseTo(basic)
      expect(hit(request({ eidolon }), 'ULT').scaling).toBeCloseTo(ult)
      expect(hit(request({ eidolon }), 'FUA').scaling).toBeCloseTo(fua)
      expect(hit(request({ eidolon, enhanced: true }), 'FUA').scaling).toBeCloseTo(fua + more)
    }
  })

  it('Pawned Asset: CRIT DMG 2.4% (2.64% at E3) and ATK 0.5% per stack', () => {
    for (const [eidolon, per] of [[0, 0.024], [3, 0.0264]] as const) {
      const none = stats(request({ eidolon }))
      const full = stats(request({ eidolon, stacks: 50 }))
      expect(full.CD - none.CD).toBeCloseTo(50 * per, 6)
      const atk = stats(request({ eidolon, injected: [buff('ATK_PERCENT', 0.25)] }))
      expect(full.ATK).toBeCloseTo(atk.ATK, 6)
    }
  })

  it('a lower Talent level and a locked B3 are injected differences', () => {
    const lower = request({ stacks: 20, injected: [buff('CRIT_DMG', 20 * -0.006), buff('ATK_PERCENT', 20 * -0.005)] })
    const text = request({ injected: [buff('CRIT_DMG', 20 * 0.018)] })
    expect(damage(lower, 'ULT')).toBeCloseTo(damage(text, 'ULT'), 6)
  })

  it('E2 CRIT Rate +18% at 15 stacks, E4 DEF ignore 12%, E6 RES PEN 20%', () => {
    const at = (stacks: number, e2: boolean) => stats(request({ eidolon: 2, stacks, e2 })).CR
    expect(at(15, true) - at(15, false)).toBeCloseTo(0.18, 6)
    expect(at(14, true) - at(14, false)).toBeCloseTo(0, 6)
    expect(damage(request({ eidolon: 4, e4: true }), 'ULT')).toBeCloseTo(damage(request({ eidolon: 4, injected: [buff('DEF_PEN', 0.12)] }), 'ULT'), 6)
    expect(damage(request({ eidolon: 6, e6: true }), 'ULT')).toBeCloseTo(damage(request({ eidolon: 6, injected: [buff('RES_PEN', 0.2)] }), 'ULT'), 6)
  })

  it('E1: +32% on Follow-Ups only', () => {
    const on = request({ eidolon: 1, e1: true })
    const text = request({ eidolon: 1, injected: [buff('DMG_PERCENT', 0.32, { damageType: 'FUA' })] })
    expect(damage(on, 'FUA')).toBeCloseTo(damage(text, 'FUA'), 6)
    expect(damage(on, 'ULT')).toBeCloseTo(damage(request({ eidolon: 1 }), 'ULT'), 6)
  })

  it('the Collector SPD is +30 to the target', () => {
    const pela = (on: boolean): DamageRequest => ({
      attacker: { ...pelaUnit, characterConditionals: {}, lightConeConditionals: {} },
      teammates: [{ ...jadeUnit(0), characterConditionals: { debtCollectorSpdBuff: on }, lightConeConditionals: {} } as KernelTeammate],
      build,
      enemy,
    })
    expect(stats(pela(true)).SPD - stats(pela(false)).SPD).toBeCloseTo(30, 6)
  })

  it('the Additional DMG is a hit on her own stats: Pawned Asset raises it, the Follow-Up and Ultimate DEF ignore do not', () => {
    const extra = (state: State) => kernel.actionDamage({ ...request(state), extraHits: [{ id: 'x', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }] }).hits.EXTRA![0]!.damage
    expect(extra({ stacks: 50 })).toBeGreaterThan(extra({}))
    expect(extra({ cone: { fuaDmgBoost: true, ultFuaDefShred: true } })).toBeCloseTo(extra({}), 6)
  })

  it('Yet Hope Is Priceless: DEF ignore 20% (36% at S5) on Ultimate and Follow-Up, DMG 12% per 20% CRIT DMG over 120%', () => {
    for (const [s, def, fua] of [[1, 0.2, 0.12], [5, 0.36, 0.2]] as const) {
      const base = { superimposition: s, stacks: 50, injected: [buff('CRIT_DMG', 0.5)] }
      const on = request({ ...base, cone: { fuaDmgBoost: false, ultFuaDefShred: true } })
      const text = request({ ...base, injected: [...base.injected, buff('DEF_PEN', def)] })
      expect(damage(on, 'ULT')).toBeCloseTo(damage(text, 'ULT'), 6)
      expect(damage(on, 'BASIC')).toBeCloseTo(damage(request(base), 'BASIC'), 6)
      // CRIT DMG is well over 200% with 50 stacks: all 4 layers.
      expect(stats(request(base)).CD).toBeGreaterThan(2)
      const boosted = request({ ...base, cone: { fuaDmgBoost: true, ultFuaDefShred: false } })
      const boostText = request({ ...base, injected: [...base.injected, buff('DMG_PERCENT', 4 * fua, { damageType: 'FUA' })] })
      expect(damage(boosted, 'FUA')).toBeCloseTo(damage(boostText, 'FUA'), 6)
    }
  })

  it('Band of Sizzling Thunder ATK +20% and Hunter of Glacial Forest CRIT DMG +25%', () => {
    for (const [set, name, stat, value] of [
      [Sets.BandOfSizzlingThunder, 'Band of Sizzling Thunder', 'ATK_PERCENT', 0.2],
      [Sets.HunterOfGlacialForest, 'Hunter of Glacial Forest', 'CRIT_DMG', 0.25],
    ] as const) {
      const relics = { ...build, relicSet1: set, relicSet2: set }
      const on = request({ relics, sets: { [name]: true } })
      const off = request({ relics, sets: { [name]: false } })
      const text = request({ relics, sets: { [name]: false }, injected: [buff(stat, value)] })
      expect(damage(on, 'ULT')).toBeCloseTo(damage(text, 'ULT'), 6)
      expect(damage(on, 'ULT')).toBeGreaterThan(damage(off, 'ULT'))
    }
  })
})

const member = (key: string, over: Pick<MemberSetup, 'kit' | 'kernel' | 'equipment'>, eidolon: number): MemberSetup => ({
  key,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  ...over,
})

function battleOf(eidolon: number, relics: KernelBuild, sets: NonNullable<MemberSetup['equipment']>['sets']) {
  const requests: DamageRequest[] = []
  const recording: FribbelsKernel = Object.create(kernel, {
    actionDamage: { value: (r: DamageRequest) => (requests.push(r), kernel.actionDamage(r)) },
  })
  const members = [
    member('jade', { kit: Jade, kernel: { unit: jadeUnit(eidolon), build: relics }, equipment: { lightCone: YetHopeIsPriceless, sets } }, eidolon),
    member('pela', { kit: Pela, kernel: { unit: pelaUnit, build }, equipment: { lightCone: ResolutionShinesAsPearlsOfSweat, sets: [] } }, 0),
  ]
  const battle = new Battle({
    members,
    policy: [
      { unit: 'jade', use: 'ultimate', when: [] },
      { unit: 'jade', use: 'skill', target: 'pela', when: [] },
      { unit: 'jade', use: 'basic', when: [] },
      { unit: 'pela', use: 'basic', when: [] },
    ],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0.5, skillPoints: 5, techniques: true },
    kernel: recording,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  return { battle, dealt, requests }
}

describe('Jade in a battle with the real kernel', () => {
  it('runs a whole battle with her Skill, Additional DMG, Ultimate and Follow-Ups, with the standard build and no kernel refusal', () => {
    for (const eidolon of [0, 6]) {
      const standard = resolveStandardBuild(loadStandardBuild('1314', 0)).build
      const t = battleOf(eidolon, standard, [{ module: TheAshblazingGrandDuke, pieces: 4 }, { module: DuranDynastyOfRunningWolves, pieces: 2 }])
      const result = t.battle.run()
      const of = (ability: string) => t.dealt.filter((d) => d.attacker === 'jade' && d.ability === ability)
      expect(of('EXTRA').length).toBeGreaterThan(0)
      expect(of('FUA').length).toBeGreaterThan(0)
      expect(of('ULT').length).toBeGreaterThan(0)
      expect(result.actions.some((a) => a.actor === 'jade' && a.action === 'skill')).toBe(true)
      for (const d of t.dealt) expect(d.damage).toBeGreaterThan(0)
    }
  })

  it('her Ultimate in a battle is the kernel ULT for the state she sends', () => {
    const t = battleOf(0, build, [])
    t.battle.member('jade').instance.onBattleStart!({ techniques: false })
    t.battle.party.setEnergy('jade', 140)
    t.battle.member('jade').instance.actions.ultimate!.use()
    const own = t.dealt.filter((d) => d.attacker === 'jade' && d.ability === 'ULT')
    expect(own).toHaveLength(3)
    const priced = t.requests.find((r) => r.attacker.characterId === '1314')!
    expect(priced.attacker.characterConditionals).toMatchObject({ pawnedAssetStacks: 3, e6ResShredBuff: false })
    expect(priced.attacker.lightConeConditionals).toMatchObject({ fuaDmgBoost: true, ultFuaDefShred: true })
    for (const d of own) expect(d.damage).toBeCloseTo(damage(priced, 'ULT'), 6)
  })
})

describe('draft standard build', () => {
  it('loads and resolves, and Fribbels takes it', () => {
    const resolved = resolveStandardBuild(loadStandardBuild('1314', 0))
    const basic = kernel.basicStats(jadeUnit(0), resolved.build)
    expect(basic.ATK).toBeGreaterThan(2000)
    expect(basic.CR).toBeGreaterThan(0.6)
  })
})
