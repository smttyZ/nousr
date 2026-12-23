import { beforeAll, describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import type { BattleSetup, MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import type { MemberEquipment } from '../../equipment/equipment'
import { loadEnemyProfile } from '../../enemy/profile'
import { BoneCollectionsSereneDemesne } from '../../equipment/boneCollectionsSereneDemesne'
import { IShallBeMyOwnSword } from '../../equipment/iShallBeMyOwnSword'
import { LongevousDisciple } from '../../equipment/longevousDisciple'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { TheUnreachableSide } from '../../equipment/theUnreachableSide'
import { Blade, bladeScalings } from '../../kits/blade'
import { Jingliu, jingliuScalings } from '../../kits/jingliu'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Jingliu and Blade (buffed version 1) and their light cones through the real kernel (K11): the hits the kits deal are priced as
 * Fribbels prices them for the switches written out here from the in-game text.
 */
const profile = loadEnemyProfile('generic-moc')
const unit = (characterId: '1212b1' | '1205b1', lightConeId: string, eidolon: number) =>
  ({ characterId, lightConeId, eidolon, superimposition: 1, abilityVersion: 1 })
const unitOf = { jl: (e: number) => unit('1212b1', '23014', e), blade: (e: number) => unit('1205b1', '23009', e) }
type Who = 'jl' | 'blade'

let kernel: FribbelsKernel
const builds = {} as Record<Who, KernelBuild>
beforeAll(() => {
  kernel = new FribbelsKernel()
  for (const [who, id] of [['jl', '1212'], ['blade', '1205']] as const) {
    const resolved = resolveStandardBuild(loadStandardBuild(id, 1), { spd: (b: BenchmarkBuild) => kernel.basicStats(unitOf[who](0), b).SPD })
    expect(resolved.report.spd!.missedBy).toBeUndefined()
    expect(Object.values(resolved.report.distributed).reduce((a, b) => a + b, 0)).toBe(24)
    console.log(JSON.stringify({ who, spd: resolved.report.spd!.outOfCombat, rolls: resolved.report.distributed }))
    builds[who] = resolved.build
  }
})

const enemy = () => ({ count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false })

const request = (who: Who, eidolon: number, character: Record<string, boolean | number>, lc: Record<string, boolean | number>): DamageRequest => ({
  attacker: { ...unitOf[who](eidolon), characterConditionals: character, lightConeConditionals: lc },
  teammates: [],
  build: builds[who],
  enemy: enemy(),
})

const jlState = (state: boolean, moonlight = 0, extra: Record<string, boolean | number> = {}) => ({
  talentEnhancedState: state,
  maxSyzygyDefPen: false,
  moonlightStacks: moonlight,
  e1Buffs: false,
  e2SkillDmgBuff: false,
  e4MoonlightCdBuff: state,
  e6ResPen: state,
  ...extra,
})
const bladeState = (hellscape: boolean, share = 0, stacks = 0) => ({
  enhancedStateActive: hellscape,
  hpPercentLostTotal: share,
  e1BasicUltMultiBoost: true,
  e2CrBuff: true,
  e4MaxHpIncreaseStacks: stacks,
})
const noSword = { eclipseStacks: 0, maxStackDefPen: false }
const noSide = { dmgBuff: false }

/** Fribbels' damage per 100% of the multiple, for an ability's first hit. */
const rate = (r: DamageRequest, ability: string) => {
  const hit = kernel.actionDamage(r).hits[ability]![0]!
  return hit.damage / hit.scaling!
}
const damageOf = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!.damage

function member(who: Who, eidolon: number, equipment: MemberEquipment | undefined): MemberSetup {
  const u = unitOf[who](eidolon)
  const basic = kernel.basicStats(u, builds[who])
  return {
    key: who,
    kit: who === 'jl' ? Jingliu : Blade,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: basic.HP, def: basic.DEF, baseSpd: basic.SPD },
    kernel: { unit: u, build: builds[who] },
    ...(equipment && { equipment }),
  }
}

const SWORD: MemberEquipment = {
  lightCone: IShallBeMyOwnSword,
  sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: BoneCollectionsSereneDemesne, pieces: 2 }],
}
const SIDE: MemberEquipment = {
  lightCone: TheUnreachableSide,
  sets: [{ module: LongevousDisciple, pieces: 4 }, { module: BoneCollectionsSereneDemesne, pieces: 2 }],
}
/** A module for the light cone alone: the sets have nothing that would hide what the cone does. */
const only = (lightCone: MemberEquipment['lightCone']): MemberEquipment => ({ lightCone, sets: [] })

function battleOf(members: MemberSetup[], overrides: Partial<BattleSetup> = {}) {
  const battle = new Battle({
    members,
    policy: [],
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
  const use = (who: string, name: 'basic' | 'skill' | 'ultimate') => {
    const before = dealt.length
    if (name === 'ultimate') battle.party.setEnergy(who, 200)
    battle.member(who).instance.actions[name]!.use()
    return dealt.slice(before)
  }
  const sum = (list: EngineEvents['damageDealt'][], ability: string) => list.filter((d) => d.ability === ability).reduce((a, d) => a + d.damage, 0)
  const q = (who: string, name: string) => battle.member(who).instance.quantities![name]!()
  return { battle, dealt, use, sum, q }
}

describe('Jingliu through the real kernel', () => {
  for (const eidolon of [0, 1, 2, 3, 4, 5, 6]) {
    it(`E${eidolon}: Basic ATK, Skill, Enhanced Skill and Ultimate are Fribbels' numbers`, () => {
      const s = jingliuScalings(eidolon)
      const t = battleOf([member('jl', eidolon, only(IShallBeMyOwnSword))])
      const e1 = eidolon >= 1 ? 0.8 : 0
      expect(t.sum(t.use('jl', 'basic'), 'BASIC')).toBeCloseTo(rate(request('jl', eidolon, jlState(false), noSword), 'BASIC') * s.basic, 3)
      expect(t.sum(t.use('jl', 'skill'), 'SKILL')).toBeCloseTo(rate(request('jl', eidolon, jlState(false), noSword), 'SKILL') * s.skill, 3)
      t.use('jl', 'skill')
      expect(t.q('jl', 'transmigration')).toBe(true)
      // Alone: nobody's HP to take, so no Moonlight and no Eclipse.
      const inState = jlState(true, 0, { e1Buffs: eidolon >= 1 })
      expect(t.sum(t.use('jl', 'skill'), 'SKILL')).toBeCloseTo(rate(request('jl', eidolon, inState, noSword), 'SKILL') * (s.enhanced + e1), 3)
      const ult = { ...inState, e2SkillDmgBuff: false }
      expect(t.sum(t.use('jl', 'ultimate'), 'ULT')).toBeCloseTo(rate(request('jl', eidolon, ult, noSword), 'ULT') * (s.ult + e1), 3)
    })
  }

  it('Moonlight, Frost Wraith and the E2 boost reach Fribbels, fractions included', () => {
    const at = (m: number) => damageOf(request('jl', 4, jlState(true, m), noSword), 'SKILL')
    expect(at(2.5)).toBeGreaterThan(at(2))
    expect(at(2.5)).toBeLessThan(at(3))
    expect(damageOf(request('jl', 0, jlState(true, 0, { maxSyzygyDefPen: true }), noSword), 'SKILL'))
      .toBeGreaterThan(damageOf(request('jl', 0, jlState(true), noSword), 'SKILL') * 1.05)
    expect(damageOf(request('jl', 2, jlState(true, 0, { e2SkillDmgBuff: true }), noSword), 'SKILL'))
      .toBeGreaterThan(damageOf(request('jl', 2, jlState(true), noSword), 'SKILL') * 1.2)
  })

  it('the Talent below the maximum level: the CRIT Rate in the state is lower by the difference', () => {
    const r = request('jl', 0, jlState(true, 0), noSword)
    const lower = kernel.actionDamage({ ...r, injectedBuffs: [{ stat: 'CRIT_RATE', value: -0.05, target: 'self', label: 'test' }] })
    expect(lower.stats.CR).toBeCloseTo(kernel.actionDamage(r).stats.CR - 0.05, 6)
  })
})

describe('I Shall Be My Own Sword, priced once', () => {
  it('Fribbels adds the CRIT DMG itself; the stacks and the DEF ignore come from the module only', () => {
    const none = { ...request('jl', 0, jlState(false), noSword) }
    const other = { ...none, attacker: { ...none.attacker, lightConeId: '23009', lightConeConditionals: noSide } }
    expect(kernel.actionDamage(none).stats.CD - kernel.actionDamage(other).stats.CD).toBeCloseTo(0.2, 6)

    const t = battleOf([member('jl', 0, only(IShallBeMyOwnSword)), member('blade', 0, only(TheUnreachableSide))])
    const spend = () => t.battle.party.consumeHp('blade', 1, 'blade')
    const full = (stacks: number, pen: boolean) =>
      rate(request('jl', 0, jlState(false), { eclipseStacks: stacks, maxStackDefPen: pen }), 'BASIC') * 0.5
    spend()
    expect(t.sum(t.use('jl', 'basic'), 'BASIC')).toBeCloseTo(full(1, false), 3)
    // Removed by that attack.
    expect(t.sum(t.use('jl', 'basic'), 'BASIC')).toBeCloseTo(full(0, false), 3)
    for (let i = 0; i < 4; i++) spend()
    expect(t.sum(t.use('jl', 'basic'), 'BASIC')).toBeCloseTo(full(3, true), 3)
  })

  it('takes a fractional stack count', () => {
    const at = (n: number) => damageOf(request('jl', 0, jlState(false), { eclipseStacks: n, maxStackDefPen: false }), 'BASIC')
    expect(at(1.5)).toBeCloseTo((at(1) + at(2)) / 2, 6)
  })
})

describe('Blade through the real kernel', () => {
  for (const eidolon of [0, 1, 2, 3, 4, 5, 6]) {
    it(`E${eidolon}: Basic ATK, Forest of Swords, Ultimate and Follow-Up ATK are Fribbels' numbers`, () => {
      const s = bladeScalings(eidolon)
      const t = battleOf([member('blade', eidolon, only(TheUnreachableSide))])
      const hp = () => t.battle.party.get('blade')
      const share = () => t.q('blade', 'tally_share') as number
      const stacks = () => t.q('blade', 'max_hp_stacks') as number
      // The cone's buff is the Unreachable Side's switch: up after any HP he spends, gone after an attack.
      expect(t.sum(t.use('blade', 'basic'), 'BASIC')).toBeCloseTo(rate(request('blade', eidolon, bladeState(false), noSide), 'BASIC') * s.basic, 3)

      const forest = t.use('blade', 'skill')
      expect(t.sum(forest, 'BASIC')).toBeCloseTo(damageOf(request('blade', eidolon, bladeState(true, share(), stacks()), { dmgBuff: true }), 'BASIC'), 3)

      // The Ultimate: its HP change comes first, then the tally is read. Fribbels has the tally (and E1) in its own hit.
      const before = share() * hp().maxHp
      const lost = Math.max(0, hp().hp - 0.5 * hp().maxHp)
      const ult = t.sum(t.use('blade', 'ultimate'), 'ULT')
      const used = Math.min(0.9, (before + lost) / hp().maxHp)
      const buff = { dmgBuff: lost > 0 }
      expect(ult).toBeCloseTo(damageOf(request('blade', eidolon, bladeState(true, used, stacks()), buff), 'ULT'), 3)

      // Fill the Charge with hits that take HP: the Follow-Up ATK fires on the last one, with the cone's buff from that hit.
      const from = t.dealt.length
      for (let i = 0; i < 6 && t.sum(t.dealt.slice(from), 'FUA') === 0; i++) {
        t.battle.timeline.bus.emit('enemyAttack', { enemy: t.battle.primary, attack: 'strike' })
        t.battle.party.takeDamage('blade', 1, t.battle.primary)
        t.battle.timeline.bus.emit('allyHit', { unit: 'blade', enemy: t.battle.primary, attack: 'strike', hits: 1, damage: 1 })
      }
      expect(t.sum(t.dealt.slice(from), 'FUA')).toBeCloseTo(damageOf(request('blade', eidolon, bladeState(true, 0, stacks()), { dmgBuff: true }), 'FUA'), 3)
    })
  }

  it('E4\'s Max HP is the kernel\'s', () => {
    const t = battleOf([member('blade', 4, only(TheUnreachableSide))])
    const max = t.battle.party.get('blade').maxHp
    t.battle.party.consumeHp('blade', max * 0.6, 'blade')
    const stats = (n: number) => kernel.actionDamage(request('blade', 4, bladeState(false, 0, n), noSide)).stats.HP
    expect(t.battle.party.get('blade').maxHp).toBeCloseTo(max + stats(1) - stats(0), 3)
  })

  it('a locked B3 takes off exactly the +20% Fribbels gives', () => {
    const r = request('blade', 0, bladeState(false), noSide)
    const off = { ...r, injectedBuffs: [{ stat: 'DMG_PERCENT' as const, value: -0.2, target: 'self' as const, damageType: 'FUA' as const, label: 'test' }] }
    expect(damageOf(off, 'FUA')).toBeLessThan(damageOf(r, 'FUA'))
    expect(damageOf(off, 'BASIC')).toBeCloseTo(damageOf(r, 'BASIC'), 6)
  })
})

describe('The Unreachable Side, priced once', () => {
  it('CRIT Rate and Max HP are Fribbels\'; the DMG comes from the module only', () => {
    const r = request('blade', 0, bladeState(false), noSide)
    const other = { ...r, attacker: { ...r.attacker, lightConeId: '23014', lightConeConditionals: noSword } }
    expect(kernel.actionDamage(r).stats.CR - kernel.actionDamage(other).stats.CR).toBeCloseTo(0.18, 6)

    const t = battleOf([member('blade', 0, only(TheUnreachableSide))])
    t.battle.party.consumeHp('blade', 1, 'blade')
    expect(t.sum(t.use('blade', 'basic'), 'BASIC')).toBeCloseTo(rate(request('blade', 0, bladeState(false), { dmgBuff: true }), 'BASIC') * 0.5, 3)
    expect(t.sum(t.use('blade', 'basic'), 'BASIC')).toBeCloseTo(rate(r, 'BASIC') * 0.5, 3)
  })
})

describe('a whole battle', () => {
  for (const enemyCount of [1, 3, 5]) {
    it(`${enemyCount} enemies, techniques on, full equipment, E0 and E6`, () => {
      for (const eidolon of [0, 6]) {
        const t = battleOf([member('jl', eidolon, SWORD), member('blade', eidolon, SIDE)], {
          enemyCount,
          cycles: 5,
          start: { energy: 70, skillPoints: 3, techniques: true },
          policy: ['jl', 'blade'].flatMap((u) => [
            { unit: u, use: 'ultimate', when: [] },
            { unit: u, use: 'skill', when: [] },
            { unit: u, use: 'basic', when: [] },
          ]),
        })
        const actions: string[] = []
        t.battle.timeline.bus.on('actionUsed', (a) => actions.push(`${a.actor}:${a.action}`))
        const result = t.battle.run()
        expect(actions).toEqual(expect.arrayContaining(['jl:spectral_transmigration', 'jl:moon_on_glacial_river', 'jl:ultimate', 'blade:forest_of_swords', 'blade:talent_fua', 'blade:ultimate']))
        expect(result.totalDamage).toBeGreaterThan(0)
        console.log(JSON.stringify({ enemyCount, eidolon, total: Math.round(result.totalDamage), byMember: result.damageByMember, downed: result.downed, actions: actions.length }))
      }
    })
  }
})
