import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleSetup, MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ChampionOfStreetwiseBoxing } from '../../equipment/championOfStreetwiseBoxing'
import { FiresmithOfLavaForging } from '../../equipment/firesmithOfLavaForging'
import { IronCavalryAgainstTheScourge } from '../../equipment/ironCavalryAgainstTheScourge'
import { SailingTowardsASecondLife, SECOND_LIFE_SPD } from '../../equipment/sailingTowardsASecondLife'
import { TaliaKingdomOfBanditry } from '../../equipment/taliaKingdomOfBanditry'
import { Boothill, boothillScalings } from '../../kits/boothill'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Boothill through the real kernel (K11): the hits the kit deals are priced as Fribbels prices them for the switches written out
 * here from the in-game text, and the Talent's Break DMG against Fribbels' own talent hit.
 */
const build: KernelBuild = {
  relicSet1: Sets.IronCavalryAgainstTheScourge,
  relicSet2: Sets.IronCavalryAgainstTheScourge,
  ornamentSet: Sets.TaliaKingdomOfBanditry,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 12, [Stats.CD]: 8, [Stats.ATK]: 6 },
}
const profile = loadEnemyProfile('generic-moc')
const me = 'boothill'
const unit = (eidolon: number) => ({ characterId: '1315', lightConeId: '23027', eidolon, superimposition: 1 })

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

interface State {
  standoff?: boolean
  stacks?: number
  talent?: boolean
  e2?: boolean
  broken?: boolean
  maxToughness?: number
}

const request = (eidolon: number, state: State): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      standoffActive: state.standoff === true,
      pocketTrickshotStacks: state.stacks ?? 0,
      beToCritBoost: true,
      talentBreakDmgScaling: state.talent === true,
      e1DefShred: true,
      e2BeBuff: state.e2 === true,
      e4TargetStandoffVulnerability: true,
      e6AdditionalBreakDmg: true,
    },
    lightConeConditionals: { breakDmgDefShred: true, spdBuffConditional: true },
  },
  teammates: [],
  build,
  enemy: {
    count: 1,
    level: profile.level,
    maxToughness: state.maxToughness ?? profile.toughness,
    resistance: profile.res,
    elementalWeak: true,
    weaknessBroken: state.broken === true,
  },
})

function battleOf(eidolon: number, overrides: Partial<BattleSetup> = {}, member: Partial<MemberSetup> = {}) {
  const battle = new Battle({
    members: [{
      key: me,
      kit: Boothill,
      eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 107 },
      kernel: { unit: unit(eidolon), build },
      equipment: {
        lightCone: SailingTowardsASecondLife,
        sets: [{ module: IronCavalryAgainstTheScourge, pieces: 4 }, { module: TaliaKingdomOfBanditry, pieces: 2 }],
      },
      ...member,
    }],
    policy: [{ unit: me, use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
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
    if (name === 'ultimate') battle.party.setEnergy(me, 115)
    battle.member(me).instance.actions[name]!.use()
    return dealt.slice(before)
  }
  const sum = (list: EngineEvents['damageDealt'][], ability: string) => list.filter((d) => d.ability === ability).reduce((a, d) => a + d.damage, 0)
  return { battle, dealt, use, sum }
}

/** Fribbels' damage per 100% of the multiple, for an ability's first hit. */
const rate = (r: DamageRequest, ability: 'BASIC' | 'ULT') => {
  const hit = kernel.actionDamage(r).hits[ability]![0]!
  return hit.damage / hit.scaling!
}

describe('Boothill through the real kernel', () => {
  for (const eidolon of [0, 1, 2, 3, 4, 5, 6]) {
    const s = boothillScalings(eidolon)

    it(`E${eidolon}: Basic ATK, Ultimate and Enhanced Basic ATK are Fribbels' numbers`, () => {
      const t = battleOf(eidolon)
      expect(t.sum(t.use('basic'), 'BASIC')).toBeCloseTo(rate(request(eidolon, {}), 'BASIC') * s.basic, 4)
      expect(t.sum(t.use('ultimate'), 'ULT')).toBeCloseTo(rate(request(eidolon, {}), 'ULT') * s.ult, 4)
      expect(t.sum(t.use('skill'), 'BASIC')).toBeCloseTo(rate(request(eidolon, { standoff: true }), 'BASIC') * s.enhanced, 4)
    })
  }

  /** `stacks` Pocket Trickshots, the enemy then broken without events, and the Skill. Returns the Talent's Break DMG. */
  const talentDamage = (eidolon: number, stacks: number, toughness: number) => {
    const t = battleOf(eidolon, { profile: { ...profile, toughness } })
    for (let i = 0; i < stacks; i++) {
      t.use('skill')
      t.battle.timeline.bus.emit('weaknessBroken', { enemy: t.battle.primary, attacker: me, element: 'Physical', at: 0, cycle: 1 })
      t.battle.timeline.bus.emit('attackResolved', { attacker: me, ability: 'BASIC', parts: [] })
      t.battle.gainSkillPoints(1)
    }
    t.battle.enemies.reduceToughness(t.battle.primary, 1_000_000)
    expect(t.battle.enemies.isBroken(t.battle.primary)).toBe(true)
    return t.sum(t.use('skill'), 'BREAK')
  }

  it('the Talent\'s Break DMG is Fribbels\' own talent hit, the 480 toughness cap included', () => {
    for (const toughness of [360, 480, 960]) {
      for (const stacks of [1, 2, 3]) {
        const theirs = kernel.actionDamage(request(0, { standoff: true, talent: true, stacks, broken: true, maxToughness: toughness })).hits.BASIC![1]!.damage
        expect(talentDamage(0, stacks, toughness)).toBeCloseTo(theirs, 3)
      }
    }
  })

  it('E6 is 1.4 x the multiple (text and script), where Fribbels adds a flat 40 points', () => {
    const at = (e: number) => kernel.actionDamage(request(e, { standoff: true, talent: true, stacks: 3, broken: true })).hits.BASIC![1]!.damage
    // Fribbels: 1.87 + 0.4; the kit: 1.87 x 1.4. E5's request has the same multiples without the flat 40.
    const fribbelsBase = at(5) / 1.87
    expect(at(6) / fribbelsBase).toBeCloseTo(2.27, 4)
    // The kit's E5 and E6 runs are in the same state (E2's buff from the wins included).
    expect(talentDamage(6, 3, 480) / talentDamage(5, 3, 480)).toBeCloseTo(1.4, 6)
  })

  it('Ghost Load: CRIT from the live Break Effect', () => {
    const t = battleOf(0)
    const stats = t.battle.combatStats(me)
    expect(stats.BE).toBeGreaterThan(1.5)
    const locked = kernel.actionDamage({ ...request(0, {}), attacker: { ...request(0, {}).attacker, characterConditionals: { beToCritBoost: false } } }).stats
    expect(stats.CR - locked.CR).toBeCloseTo(Math.min(0.3, 0.1 * stats.BE), 5)
    expect(stats.CD - locked.CD).toBeCloseTo(Math.min(1.5, 0.5 * stats.BE), 5)
  })

  it('the light cone\'s SPD is on the timeline and matches the kernel\'s', () => {
    const t = battleOf(0, {}, { stats: { maxHp: 1_000_000, def: 1000, baseSpd: 107 } })
    const before = t.battle.timeline.spd(me)
    t.battle.run()
    expect(t.battle.timeline.modifiers.has(me, `${SECOND_LIFE_SPD}:${me}`)).toBe(true)
    expect(t.battle.timeline.spd(me) - before).toBeCloseTo(0.12 * 107, 6)
  })

  it('Break DMG ignores 20% DEF through the light cone\'s switch, ATK damage does not', () => {
    const on = request(0, { broken: true })
    const off = request(0, { broken: true })
    off.attacker.lightConeConditionals = { breakDmgDefShred: false, spdBuffConditional: true }
    expect(kernel.actionDamage(on).hits.BREAK![0]!.damage).toBeGreaterThan(kernel.actionDamage(off).hits.BREAK![0]!.damage * 1.05)
    expect(rate(on, 'BASIC')).toBeCloseTo(rate(off, 'BASIC'), 6)
  })

  it('Firesmith and Streetwise Boxing move the real numbers by their values', () => {
    const sets = (value: Record<string, boolean | number>, name: string): DamageRequest => ({
      ...request(0, {}),
      build: { ...build, relicSet1: name, relicSet2: name },
      setConditionals: value,
    })
    const boxing = (n: number) => kernel.actionDamage(sets({ [ChampionOfStreetwiseBoxing.name]: n }, ChampionOfStreetwiseBoxing.name)).stats.ATK
    expect(boxing(2.5) - boxing(0)).toBeCloseTo((boxing(5) - boxing(0)) / 2, 6)
    expect(boxing(5)).toBeGreaterThan(boxing(0))
    const fire = (on: boolean) => kernel.actionDamage(sets({ [FiresmithOfLavaForging.name]: on }, FiresmithOfLavaForging.name))
    expect(fire(true).hits.BASIC![0]!.damage).toBeCloseTo(fire(false).hits.BASIC![0]!.damage, 6)
  })
})

describe('a whole battle', () => {
  it('runs with every action against enemies that attack back, at E0 and E6', () => {
    for (const eidolon of [0, 6]) {
      const t = battleOf(eidolon, {
        enemyCount: 3,
        cycles: 5,
        policy: [{ unit: me, use: 'ultimate', when: [] }, { unit: me, use: 'skill', when: [] }, { unit: me, use: 'basic', when: [] }],
      })
      const actions: string[] = []
      t.battle.timeline.bus.on('actionUsed', (a) => actions.push(a.action))
      const result = t.battle.run()
      expect(actions).toEqual(expect.arrayContaining(['skill', 'enhanced_basic', 'ultimate']))
      expect(result.damageByAbility[me]!.BREAK).toBeGreaterThan(0)
      console.log(JSON.stringify({ eidolon, total: Math.round(result.totalDamage), byAbility: result.damageByAbility[me], actions: actions.length }))
    }
  })
})

describe('the draft standard build', () => {
  it('loads and resolves, and reaches its SPD target', () => {
    const file = loadStandardBuild('1315', 0)
    const { report } = resolveStandardBuild(file, { spd: (b: BenchmarkBuild) => kernel.basicStats(unit(0), b).SPD })
    console.log(JSON.stringify({ distributed: report.distributed, spd: report.spd, solved: report.spdSolved?.moveText }))
    expect(report.spd!.missedBy).toBeUndefined()
    expect(report.spd!.outOfCombat).toBeGreaterThanOrEqual(145)
    expect(Object.values(report.distributed).reduce((a, b) => a + b, 0)).toBe(24)
  })
})
