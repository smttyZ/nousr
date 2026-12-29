import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EpochEtchedInGoldenBlood } from '../../equipment/epochEtchedInGoldenBlood'
import { ResolutionShinesAsPearlsOfSweat } from '../../equipment/resolutionShinesAsPearlsOfSweat'
import { Cerydra, cerydraScalings, PEERAGE_CHARGE, PEERAGE_MODIFIER } from '../../kits/cerydra'
import { Pela } from '../../kits/pela'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelTeammate, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Cerydra (1412) through the real kernel. The holder is Pela (1106), whose Basic ATK, Skill and Ultimate all deal damage.
 * Each number from Fribbels' Cerydra switches is checked against the in-game text written out as an injected buff.
 */

const build: KernelBuild = {
  relicSet1: Sets.SacerdosRelivedOrdeal,
  relicSet2: Sets.SacerdosRelivedOrdeal,
  ornamentSet: Sets.LushakaTheSunkenSeas,
  body: Stats.ATK_P,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 4, [Stats.CD]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const enemy = { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }
const cerydraUnit = (eidolon: number, superimposition = 1, lightConeId = '23048'): KernelUnit => ({ characterId: '1412', lightConeId, eidolon, superimposition })
/** Pela's own sets give the team nothing, so Cerydra's numbers are only her own. */
const pelaBuild: KernelBuild = { ...build, relicSet1: Sets.MusketeerOfWildWheat, relicSet2: Sets.MusketeerOfWildWheat, ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm }
const pelaUnit: KernelUnit = { characterId: '1106', lightConeId: '21015', eidolon: 0, superimposition: 5 }

/** Pela attacking, with Cerydra as her teammate in the given state. */
function pelaRequest(
  eidolon: number,
  cerydra: Record<string, number | boolean> = {},
  injected: InjectedBuff[] = [],
  cone: Record<string, boolean> = { skillDmgBoost: false },
  superimposition = 1,
): DamageRequest {
  return {
    attacker: { ...pelaUnit, characterConditionals: {}, lightConeConditionals: {} },
    teammates: [{
      ...cerydraUnit(eidolon, superimposition),
      characterConditionals: {
        militaryMerit: false,
        peerage: false,
        teammateATKValue: 0,
        spdBuff: false,
        cyreneSpecialEffect: false,
        e1DefPen: false,
        e2DmgBoost: false,
        e6Buffs: false,
        ...cerydra,
      },
      lightConeConditionals: cone,
    } as KernelTeammate],
    build,
    injectedBuffs: injected,
    enemy,
  }
}

const cerydraRequest = (eidolon: number, injected: InjectedBuff[] = [], superimposition = 1): DamageRequest => ({
  attacker: {
    ...cerydraUnit(eidolon, superimposition),
    characterConditionals: { spdBuff: false, crBuff: true, atkToCd: true, e2DmgBoost: false, e4UltDmg: eidolon >= 4, e6Buffs: false },
  },
  teammates: [],
  build,
  injectedBuffs: injected,
  enemy,
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const damage = (request: DamageRequest, ability: string) => kernel.actionDamage(request).hits[ability]![0]!.damage
const stats = (request: DamageRequest) => kernel.actionDamage(request).stats
const skillOnly = (stat: InjectedBuff['stat'], value: number): InjectedBuff => ({ stat, value, target: 'team', damageType: 'SKILL' })

describe('Cerydra\'s Fribbels switches are the in-game text', () => {
  it('Peerage: Skill DMG CRIT DMG +72% and RES PEN +10% (79.2% / 10.4% at E3), nothing on Basic ATK or Ultimate', () => {
    for (const eidolon of [0, 3]) {
      const s = cerydraScalings(eidolon)
      // Fribbels gates Peerage on the Merit switch; with a teammateATKValue of 0 the Merit adds nothing else.
      const on = pelaRequest(eidolon, { militaryMerit: true, peerage: true })
      const text = pelaRequest(eidolon, { militaryMerit: true }, [skillOnly('CRIT_DMG', s.skillCd), skillOnly('RES_PEN', s.skillResPen)])
      expect(damage(on, 'SKILL')).toBeCloseTo(damage(text, 'SKILL'), 6)
      expect(damage(on, 'SKILL')).toBeGreaterThan(damage(pelaRequest(eidolon), 'SKILL'))
      expect(damage(on, 'BASIC')).toBeCloseTo(damage(pelaRequest(eidolon), 'BASIC'), 6)
      expect(damage(on, 'ULT')).toBeCloseTo(damage(pelaRequest(eidolon), 'ULT'), 6)
    }
  })

  it('a lower Skill level is an injected difference on Skill DMG only', () => {
    const lower = pelaRequest(0, { militaryMerit: true, peerage: true }, [skillOnly('CRIT_DMG', -0.072), skillOnly('RES_PEN', -0.01)])
    const text = pelaRequest(0, { militaryMerit: true }, [skillOnly('CRIT_DMG', 0.648), skillOnly('RES_PEN', 0.09)])
    expect(damage(lower, 'SKILL')).toBeCloseTo(damage(text, 'SKILL'), 6)
  })

  it('Talent: the holder gets 24% of her ATK (25.2% at E5)', () => {
    for (const [eidolon, share] of [[0, 0.24], [5, 0.252]] as const) {
      const without = stats(pelaRequest(eidolon)).ATK
      const merit = stats(pelaRequest(eidolon, { militaryMerit: true, teammateATKValue: 3000 })).ATK
      expect(merit - without).toBeCloseTo(3000 * share, 6)
    }
  })

  it('the light cone: the target\'s Skill DMG +54% at S1 and +108% at S5', () => {
    for (const [s, value] of [[1, 0.54], [5, 1.08]] as const) {
      const on = pelaRequest(0, {}, [], { skillDmgBoost: true }, s)
      const text = pelaRequest(0, {}, [skillOnly('DMG_PERCENT', value)], { skillDmgBoost: false }, s)
      expect(damage(on, 'SKILL')).toBeCloseTo(damage(text, 'SKILL'), 6)
      expect(damage(on, 'BASIC')).toBeCloseTo(damage(pelaRequest(0, {}, [], { skillDmgBoost: false }, s), 'BASIC'), 6)
    }
  })

  it('the light cone\'s ATK% is already in Fribbels\' stats: S5 gives more ATK than S1', () => {
    const basic = (s: number) => kernel.basicStats(cerydraUnit(0, s), build).ATK
    const base = kernel.basicStats(cerydraUnit(0, 1), { ...build, substatRolls: {} }).ATK
    expect(basic(5) - basic(1)).toBeGreaterThan(0)
    expect(basic(5) - basic(1)).toBeLessThan(base)
  })

  it('her own Merit ATK, injected as UNCONVERTIBLE_ATK too, does not raise B1\'s CRIT DMG', () => {
    const atk: InjectedBuff = { stat: 'ATK', value: 500, target: 'self' }
    const plain = stats(cerydraRequest(0))
    const merit = stats(cerydraRequest(0, [atk, { ...atk, stat: 'UNCONVERTIBLE_ATK' }]))
    expect(merit.ATK - plain.ATK).toBeCloseTo(500, 6)
    expect(merit.CD).toBeCloseTo(plain.CD, 9)
    // Without the second entry B1 would count it (when below the cap).
    expect(stats(cerydraRequest(0, [atk])).CD).toBeGreaterThanOrEqual(plain.CD)
  })
})

const member = (key: string, over: Partial<MemberSetup> & Pick<MemberSetup, 'kit' | 'kernel'>, eidolon: number): MemberSetup => ({
  key,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
  ...over,
})

function battleOf(eidolon: number) {
  const requests: DamageRequest[] = []
  const recording: FribbelsKernel = Object.create(kernel, {
    actionDamage: { value: (request: DamageRequest) => (requests.push(request), kernel.actionDamage(request)) },
  })
  const members = [
    member('pela', { kit: Pela, kernel: { unit: pelaUnit, build: pelaBuild }, equipment: { lightCone: ResolutionShinesAsPearlsOfSweat, sets: [] } }, 0),
    member('cerydra', {
      kit: Cerydra,
      kernel: { unit: cerydraUnit(eidolon), build },
      equipment: { lightCone: EpochEtchedInGoldenBlood, sets: [] },
    }, eidolon),
  ]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: recording,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const use = (key: string, action: string, target?: string) => battle.member(key).instance.actions[action]!.use(target)
  const last = (attacker: string) => dealt.filter((d) => d.attacker === attacker).at(-1)!.damage
  return { battle, use, last, requests }
}

describe('Cerydra in a battle with the real kernel', () => {
  it('the holder\'s Skill with Peerage, Merit ATK and the light cone buff is Fribbels\' number', () => {
    const t = battleOf(0)
    // Six Charge: one per Skill.
    for (let i = 0; i < PEERAGE_CHARGE; i++) {
      t.battle.gainSkillPoints(1)
      t.use('cerydra', 'skill', 'pela')
    }
    const atk = t.battle.combatStats('cerydra').ATK
    t.use('pela', 'skill')
    // The request Pela's Skill was priced with: the latest one of hers with Peerage on.
    const priced = t.requests.filter((r) => r.attacker.characterId === '1106' && r.teammates[0]!.characterConditionals!.peerage === true).at(-1)!
    const cerydra = priced.teammates[0]!
    expect(cerydra.characterConditionals).toMatchObject({ militaryMerit: true, peerage: true, spdBuff: false })
    // Her SPD +20 is supplied by the kit: for a character without a memosprite it is the same as Fribbels' own switch.
    const spd = priced.injectedBuffs!.filter((b) => b.stat === 'SPD')
    expect(spd).toMatchObject([{ value: 20, target: 'self' }])
    const switched = {
      ...priced,
      injectedBuffs: priced.injectedBuffs!.filter((b) => b.stat !== 'SPD'),
      teammates: [{ ...cerydra, characterConditionals: { ...cerydra.characterConditionals, spdBuff: true } }],
    }
    expect(kernel.actionDamage(priced).stats.SPD).toBeCloseTo(kernel.actionDamage(switched).stats.SPD, 9)
    expect(damage(priced, 'SKILL')).toBeCloseTo(damage(switched, 'SKILL'), 6)
    expect(cerydra.characterConditionals!.teammateATKValue as number).toBeCloseTo(atk, 6)
    expect(cerydra.lightConeConditionals).toMatchObject({ skillDmgBoost: true })
    expect(t.last('pela')).toBeCloseTo(damage(priced, 'SKILL'), 6)
    const bare = { ...priced, teammates: [{ ...cerydra, characterConditionals: { ...cerydra.characterConditionals, peerage: false }, lightConeConditionals: { skillDmgBoost: false } }] }
    expect(damage(priced, 'SKILL')).toBeGreaterThan(damage(bare, 'SKILL'))
    // Coup de Main has used the Peerage up.
    expect(t.battle.timeline.modifiers.has('pela', PEERAGE_MODIFIER)).toBe(false)
  })

  it('when she holds Merit herself her ATK share does not compound over many actions', () => {
    const t = battleOf(0)
    t.use('cerydra', 'skill', 'cerydra')
    const bonus = () => t.battle.member('cerydra').instance.attackerState(t.battle.primary).injectedBuffs!.find((b) => b.stat === 'ATK')!.value
    const first = bonus()
    for (let i = 0; i < 5; i++) t.use('cerydra', 'basic')
    expect(bonus()).toBeCloseTo(first, 6)
    expect(t.battle.combatStats('cerydra').ATK).toBeCloseTo(first / 0.24 + first, 6)
  })

  it('her Ultimate is Fribbels\' ULT for the same state, E0 and E4', () => {
    for (const eidolon of [0, 4]) {
      const t = battleOf(eidolon)
      t.battle.party.setEnergy('cerydra', 130)
      t.use('cerydra', 'ultimate')
      // E2 is on as well at E4: a teammate holds the Merit.
      const request = cerydraRequest(eidolon)
      request.attacker.characterConditionals!.e2DmgBoost = eidolon >= 2
      const hit = kernel.actionDamage(request).hits.ULT![0]!
      expect(hit.scaling).toBeCloseTo(cerydraScalings(eidolon).ult + (eidolon >= 4 ? 2.4 : 0), 9)
      // Merit is on Pela (first in the team), so her own numbers have no self buffs.
      expect(t.last('cerydra')).toBeCloseTo(hit.damage, 6)
    }
  })

  it('NOT MODELLED, worked number: one Talent Additional DMG hit next to her Ultimate', () => {
    const request: DamageRequest = {
      ...cerydraRequest(0),
      extraHits: [{ id: 'talent', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 0.6 }],
    }
    const result = kernel.actionDamage(request)
    const extra = result.hits.EXTRA![0]!.damage
    const ult = result.hits.ULT![0]!.damage
    console.log(`Cerydra E0: ATK ${Math.round(result.stats.ATK)}, ULT ${Math.round(ult)} per enemy, Talent hit ${Math.round(extra)}, x20 ${Math.round(extra * 20)}`)
    expect(extra).toBeGreaterThan(0)
  })
})
