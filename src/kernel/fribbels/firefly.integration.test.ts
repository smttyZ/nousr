import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleSetup, MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ForgeOfTheKalpagniLantern } from '../../equipment/forgeOfTheKalpagniLantern'
import { IronCavalryAgainstTheScourge } from '../../equipment/ironCavalryAgainstTheScourge'
import { WhereaboutsShouldDreamsRest } from '../../equipment/whereaboutsShouldDreamsRest'
import { Firefly, fireflyScalings } from '../../kits/firefly'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import { SUPER_BREAK_ABILITY } from '../types'
import type { BenchmarkBuild, DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Firefly (buffed, Fribbels' 1310b1) through the real kernel (K11): the hits the kit deals are priced as Fribbels prices
 * them for the switches written out here from the in-game text, not read from the kit.
 */
const build: KernelBuild = {
  relicSet1: Sets.IronCavalryAgainstTheScourge,
  relicSet2: Sets.IronCavalryAgainstTheScourge,
  ornamentSet: Sets.ForgeOfTheKalpagniLantern,
  body: Stats.ATK_P,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 12, [Stats.ATK_P]: 8, [Stats.ATK]: 6 },
}
const profile = loadEnemyProfile('generic-moc')
const me = 'firefly'
const unit = (eidolon: number, superimposition = 1) => ({ characterId: '1310b1', lightConeId: '23025', eidolon, superimposition })

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

interface State {
  combustion: boolean
  e1?: boolean
  broken?: boolean
  count?: number
}

const request = (eidolon: number, state: State): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      enhancedStateActive: state.combustion,
      enhancedStateSpdBuff: state.combustion,
      superBreakDmg: false,
      atkToBeConversion: true,
      talentDmgReductionBuff: state.combustion,
      e1DefShred: state.e1 === true,
      e4ResBuff: true,
      e6Buffs: true,
    },
    lightConeConditionals: { routedVulnerability: false },
  },
  setConditionals: { 'Forge of the Kalpagni Lantern': true },
  teammates: [],
  build,
  enemy: {
    count: state.count ?? 1,
    level: profile.level,
    maxToughness: profile.toughness,
    resistance: profile.res,
    elementalWeak: true,
    weaknessBroken: state.broken === true,
  },
})

const member = (eidolon: number, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key: me,
  kit: Firefly,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 104 },
  kernel: { unit: unit(eidolon), build },
  equipment: {
    lightCone: WhereaboutsShouldDreamsRest,
    sets: [{ module: IronCavalryAgainstTheScourge, pieces: 4 }, { module: ForgeOfTheKalpagniLantern, pieces: 2 }],
  },
  ...extra,
})

function battleOf(eidolon: number, enemyCount = 1, overrides: Partial<BattleSetup> = {}) {
  const battle = new Battle({
    members: [member(eidolon)],
    policy: [],
    profile,
    enemyCount,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const use = (name: 'basic' | 'skill' | 'ultimate') => {
    const before = dealt.length
    battle.member(me).instance.actions[name]!.use()
    const by: Record<string, number> = {}
    for (const d of dealt.slice(before)) if (d.ability === 'BASIC' || d.ability === 'SKILL') by[d.enemy] = (by[d.enemy] ?? 0) + d.damage
    return by
  }
  const combust = () => {
    battle.party.setEnergy(me, 240)
    use('ultimate')
  }
  return { battle, dealt, use, combust }
}

/** Fribbels' damage per 100% of the multiple, for an ability's one hit. */
const rate = (r: DamageRequest, ability: 'BASIC' | 'SKILL') => {
  const hit = kernel.actionDamage(r).hits[ability]![0]!
  return hit.damage / hit.scaling!
}

describe('Firefly through the real kernel', () => {
  for (const eidolon of [0, 1, 3, 5, 6]) {
    const s = fireflyScalings(eidolon)

    it(`E${eidolon}: Basic ATK and Skill outside the state`, () => {
      const t = battleOf(eidolon)
      expect(t.use('basic').enemy1).toBeCloseTo(rate(request(eidolon, { combustion: false }), 'BASIC') * s.basic, 4)
      expect(t.use('skill').enemy1).toBeCloseTo(rate(request(eidolon, { combustion: false }), 'SKILL') * s.skill, 4)
    })

    it(`E${eidolon}: Enhanced Basic ATK and Enhanced Skill, the Break Effect read live`, () => {
      const t = battleOf(eidolon, 3)
      t.combust()
      expect(t.use('basic').enemy2).toBeCloseTo(rate(request(eidolon, { combustion: true, count: 3 }), 'BASIC') * s.enhancedBasic, 4)
      const skillState = { combustion: true, e1: eidolon >= 1, count: 3 }
      const be = Math.min(3.6, kernel.actionDamage(request(eidolon, skillState)).stats.BE)
      expect(be).toBeGreaterThan(1.5)
      const by = t.use('skill')
      const per = rate(request(eidolon, skillState), 'SKILL')
      expect(by.enemy2).toBeCloseTo(per * (s.enhancedMain + 0.2 * be), 4)
      expect(by.enemy1).toBeCloseTo(per * (s.enhancedAdjacent + 0.1 * be), 4)
    })
  }

  it('combatStats reports the Break Effect the kit reads: rolls, sets, light cone, B1 and the ATK conversion', () => {
    const t = battleOf(0)
    const outside = t.battle.combatStats(me)
    t.combust()
    const inside = t.battle.combatStats(me)
    // B1's +25%; ATK does not change with the state.
    expect(inside.BE - outside.BE).toBeCloseTo(0.25, 6)
    expect(inside.SPD - outside.SPD).toBeCloseTo(60, 4)
    expect(inside.breakEfficiency).toBeCloseTo(0.5, 6)
    const expected = kernel.actionDamage(request(0, { combustion: true })).stats
    expect(inside.BE).toBeCloseTo(expected.BE, 6)
    // The light cone's 60% is in it: without the light cone's id the figure is lower by that much.
    const bare = kernel.actionDamage({ ...request(0, { combustion: true }), attacker: { ...request(0, { combustion: true }).attacker, lightConeId: '23024', lightConeConditionals: {} } }).stats
    expect(expected.ATK).toBeGreaterThan(1800)
    expect(expected.BE).toBeGreaterThan(bare.BE)
  })

  it('the light cone\'s all-damage Routed switch stays off', () => {
    const on = request(0, { combustion: true, broken: true })
    on.attacker.lightConeConditionals = { routedVulnerability: true }
    const off = request(0, { combustion: true, broken: true })
    expect(rate(on, 'BASIC')).toBeGreaterThan(rate(off, 'BASIC') * 1.1)
    const t = battleOf(0)
    t.battle.party.setEnergy(me, 0)
    expect(t.use('basic').enemy1).toBeCloseTo(rate(request(0, { combustion: false }), 'BASIC') * 1.0, 4)
  })

  it('Routed is worth 24% on Break and Super Break DMG alone, as Fribbels prices those with its own switch', () => {
    const t = battleOf(0)
    const injectedBuffs = WhereaboutsShouldDreamsRest.create(t.battle, t.battle.member(me)).attackerState!('enemy1').injectedBuffs!
    const at = (extra: Partial<DamageRequest>, routed = false) => {
      const base = request(0, { combustion: true, broken: true })
      base.attacker.lightConeConditionals = { routedVulnerability: routed }
      return kernel.actionDamage({ ...base, superBreak: true, ...extra }).hits
    }
    const [plain, ours, theirs] = [at({}), at({ injectedBuffs }), at({}, true)]
    for (const ability of ['BREAK', SUPER_BREAK_ABILITY]) {
      // It adds to the 20% more Break DMG taken in Complete Combustion.
      expect(ours[ability]![0]!.damage / plain[ability]![0]!.damage).toBeCloseTo(1.44 / 1.2, 6)
      expect(ours[ability]![0]!.damage).toBeCloseTo(theirs[ability]![0]!.damage, 4)
    }
    expect(ours.BASIC![0]!.damage).toBeCloseTo(plain.BASIC![0]!.damage, 6)
  })

  it('Iron Cavalry adds the 10% DEF ignore to Super Break DMG', () => {
    const t = battleOf(0)
    const set = IronCavalryAgainstTheScourge.create(t.battle, t.battle.member(me), 4)
    t.battle.timeline.bus.emit('actionStarted', { actor: me, action: 'x', kind: 'basic', followUp: false })
    const at = (extra: Partial<DamageRequest>) => kernel.actionDamage({ ...request(0, { combustion: true, broken: true }), superBreak: true, ...extra }).hits
    const [plain, ours] = [at({}), at(set.attackerState!('enemy1'))]
    expect(ours[SUPER_BREAK_ABILITY]![0]!.damage / plain[SUPER_BREAK_ABILITY]![0]!.damage).toBeGreaterThan(1.04)
    expect(ours.BREAK![0]!.damage).toBeCloseTo(plain.BREAK![0]!.damage, 6)
  })

  it('Forge of the Kalpagni Lantern\'s switch is worth 40% Break Effect', () => {
    const off = request(0, { combustion: false })
    off.setConditionals = { 'Forge of the Kalpagni Lantern': false }
    const gain = kernel.actionDamage(request(0, { combustion: false })).stats.BE - kernel.actionDamage(off).stats.BE
    expect(gain).toBeCloseTo(0.4, 6)
  })

  it('Super Break through the real kernel: dealt for a broken enemy, Routed applied and slowing it', () => {
    const t = battleOf(0, 1, { profile: { ...profile, toughness: 60 } })
    t.combust()
    t.use('basic')
    t.use('basic')
    expect(t.battle.enemies.isBroken('enemy1')).toBe(true)
    const from = t.dealt.length
    t.use('basic')
    const supers = t.dealt.slice(from).filter((d) => d.ability === SUPER_BREAK_ABILITY)
    expect(supers).toHaveLength(1)
    expect(supers[0]!.damage).toBeGreaterThan(0)
    expect(t.battle.timeline.modifiers.has('enemy1', 'lightcone.23025.routed')).toBe(true)
    expect(t.battle.timeline.spd('enemy1')).toBeCloseTo(profile.spd * 0.8, 6)
  })

  it('E6: more damage and more Break Efficiency than E5', () => {
    const at = (e: number) => kernel.actionDamage(request(e, { combustion: true }))
    expect(rate(request(6, { combustion: true }), 'BASIC')).toBeGreaterThan(rate(request(5, { combustion: true }), 'BASIC') * 1.05)
    expect(at(6).stats.breakEfficiency! - at(5).stats.breakEfficiency!).toBeCloseTo(0.5, 6)
  })
})

describe('the draft standard build', () => {
  it('loads and resolves, and reaches its SPD target', () => {
    const file = loadStandardBuild('1310', 1)
    const { report } = resolveStandardBuild(file, { spd: (b: BenchmarkBuild) => kernel.basicStats(unit(0), b).SPD })
    console.log(JSON.stringify({ distributed: report.distributed, spd: report.spd, solved: report.spdSolved?.moveText }))
    expect(report.spd!.missedBy).toBeUndefined()
    expect(report.spd!.outOfCombat).toBeGreaterThanOrEqual(150.01)
    expect(Object.values(report.distributed).reduce((a, b) => a + b, 0)).toBe(24)
  })
})
