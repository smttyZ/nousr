import { describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { BrighterThanTheSun } from '../../equipment/brighterThanTheSun'
import { MusketeerOfWildWheat, RutilantArena } from '../../equipment/index'
import { DanHeng } from '../../kits/danHeng'
import { HIT_SPLITS, ImbibitorLunae, ULT_SPLIT } from '../../kits/imbibitorLunae'
import type { Rule } from '../../scenario/types'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Dan Heng • Imbibitor Lunae through the real kernel, on his standard build and Brighter Than the Sun: every hit is Fribbels'
 * own number for the same state times that hit's share, the light cone is counted once, and whole battles run.
 */
const kernel = new FribbelsKernel()
const profile = loadEnemyProfile('generic-moc')
const build = resolveStandardBuild(loadStandardBuild('1213', 0)).build

const unit = (eidolon: number, ex: boolean) => ({
  characterId: kernel.characterId('1213', 0),
  lightConeId: '23015',
  eidolon,
  superimposition: 1,
  ex: ex ? 1 : 0,
})

const member = (eidolon: number, ex: boolean): MemberSetup => ({
  key: 'dh',
  kit: ImbibitorLunae,
  eidolon,
  affinitiveEidolon: ex,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 102 },
  kernel: { unit: unit(eidolon, ex), build },
  equipment: {
    lightCone: BrighterThanTheSun,
    sets: [{ module: MusketeerOfWildWheat, pieces: 4 }, { module: RutilantArena, pieces: 2 }],
  },
})

function battleOf(options: { eidolon?: number, ex?: boolean, enemies?: number, policy?: Rule[], cycles?: number, techniques?: boolean, skillPoints?: number } = {}) {
  const battle = new Battle({
    members: [member(options.eidolon ?? 0, options.ex ?? false)],
    policy: options.policy ?? [{ unit: 'dh', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 3,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: options.techniques ?? false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  return { battle, dealt, actions }
}

function request(eidolon: number, ex: boolean, conditionals: Record<string, number | boolean>, dragonsCall: number, enemies = 1): DamageRequest {
  return {
    attacker: {
      ...unit(eidolon, ex),
      characterConditionals: { basicEnhanced: 0, skillOutroarStacks: 0, talentRighteousHeartStacks: 0, e6ResPenStacks: 0, ex1DmgBuff: false, ...conditionals },
      lightConeConditionals: { dragonsCallStacks: dragonsCall },
    },
    teammates: [],
    build,
    enemy: { count: enemies, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
  }
}

const price = (r: DamageRequest, ability: 'BASIC' | 'ULT' | 'FUA') => kernel.actionDamage(r).damage[ability]!

describe('each hit is Fribbels\' number for the state it is dealt in', () => {
  const names = ['basic', 'transcendence', 'divine_spear', 'fulgurant_leap'] as const
  it.each([0, 1, 3, 5, 6])('E%i: the four Basic ATKs', (eidolon) => {
    for (const [n, name] of names.entries()) {
      const { battle, dealt } = battleOf({ eidolon })
      battle.member('dh').instance.actions[name]!.use()
      const split = HIT_SPLITS[n]!.main
      expect(dealt).toHaveLength(split.length)
      split.forEach((share, i) => {
        const righteous = Math.min(eidolon >= 1 ? 10 : 6, i * (eidolon >= 1 ? 2 : 1))
        const outroar = n >= 2 ? Math.max(0, Math.min(4, i - 2)) : 0
        // Brighter Than the Sun: one stack, gained with this Basic ATK.
        const fribbels = price(request(eidolon, false, { basicEnhanced: n, talentRighteousHeartStacks: righteous, skillOutroarStacks: outroar }, 1), 'BASIC')
        expect(dealt[i]!.damage, `${name} hit ${i + 1}`).toBeCloseTo(fribbels * share, 6)
      })
    }
  })

  it('the neighbours of Fulgurant Leap take 180% / 500% of the primary\'s number, from the 4th hit', () => {
    const { battle, dealt } = battleOf({ enemies: 3 })
    battle.member('dh').instance.actions.fulgurant_leap!.use()
    const neighbours = dealt.filter((d) => d.enemy !== battle.primary)
    expect(neighbours).toHaveLength(8)
    const fribbels = price(request(0, false, { basicEnhanced: 3, talentRighteousHeartStacks: 3, skillOutroarStacks: 1 }, 1, 3), 'BASIC')
    expect(neighbours[0]!.damage).toBeCloseTo(fribbels * (1.8 / 5) * 0.25, 6)
  })

  it.each([0, 5])('E%i: the Ultimate, 3 hits and 140%% / 300%% on the neighbours', (eidolon) => {
    const { battle, dealt } = battleOf({ eidolon, enemies: 3 })
    battle.party.setEnergy('dh', 140)
    battle.member('dh').instance.actions.ultimate!.use()
    const ratio = eidolon >= 5 ? 1.512 / 3.24 : 1.4 / 3
    ULT_SPLIT.forEach((share, i) => {
      const fribbels = price(request(eidolon, false, { talentRighteousHeartStacks: i * (eidolon >= 1 ? 2 : 1) }, 0, 3), 'ULT')
      const hit = dealt.slice(i * 3, i * 3 + 3)
      expect(hit.find((d) => d.enemy === battle.primary)!.damage).toBeCloseTo(fribbels * share, 6)
      expect(hit.find((d) => d.enemy !== battle.primary)!.damage).toBeCloseTo(fribbels * share * ratio, 6)
    })
  })

  it('the Affinitive Eidolon\'s Follow-Up: Fribbels\' FUA hit split over 6, with the +240% and no Dragon\'s Call', () => {
    const { battle, dealt, actions } = battleOf({ ex: true })
    battle.spendSkillPoints(5, 'dh')
    battle.performAction('dh', 'nothing', 'trigger', () => {})
    expect(actions.map((a) => a.action)).toContain('affinitive_follow_up')
    const fua = dealt.filter((d) => d.ability === 'FUA')
    expect(fua).toHaveLength(6)
    for (const [i, share] of [0.16, 0.16, 0.16, 0.16, 0.16, 0.2].entries()) {
      const fribbels = price(request(0, true, { ex1DmgBuff: true, talentRighteousHeartStacks: i }, 0), 'FUA')
      expect(fua[i]!.damage).toBeCloseTo(fribbels * share, 6)
    }
    expect(kernel.actionDamage(request(0, true, { ex1DmgBuff: true }, 0)).hits.FUA![0]!.scaling).toBeCloseTo(5, 12)
    expect(price(request(0, true, { ex1DmgBuff: true }, 0), 'FUA')).toBeGreaterThan(price(request(0, true, {}, 0), 'FUA') * 1.5)
  })

  it('E6: after another ally\'s Ultimate, the first hit of Fulgurant Leap is Fribbels\' number with one stack of RES PEN', () => {
    const danHeng: MemberSetup = {
      key: 'friend',
      kit: DanHeng,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
      kernel: { unit: { characterId: kernel.characterId('1002', 0), lightConeId: '21003', eidolon: 0, superimposition: 1 }, build: resolveStandardBuild(loadStandardBuild('1002', 0)).build },
    }
    const battle = new Battle({
      members: [member(6, false), danHeng],
      policy: [],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 1,
      start: { energy: 0, skillPoints: 5, techniques: false },
      kernel,
    })
    const dealt: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
    battle.party.setEnergy('friend', 100)
    battle.member('friend').instance.actions.ultimate!.use()
    const before = dealt.length
    battle.member('dh').instance.actions.fulgurant_leap!.use()
    const state = (stacks: number) => {
      const r = request(6, false, { basicEnhanced: 3, e6ResPenStacks: stacks }, 1)
      return price({ ...r, teammates: [{ ...danHeng.kernel.unit, characterConditionals: {} }] }, 'BASIC') * HIT_SPLITS[3]!.main[0]!
    }
    expect(dealt[before]!.damage).toBeCloseTo(state(1), 6)
    expect(state(1)).toBeGreaterThan(state(0) * 1.1)
  })
})

describe('Brighter Than the Sun is counted once', () => {
  it('no stack before a Basic ATK, one on the first, and its 6% Energy Regeneration Rate on that energy', () => {
    const { battle, dealt } = battleOf()
    battle.member('dh').instance.actions.basic!.use()
    expect(dealt[0]!.damage).toBeCloseTo(price(request(0, false, {}, 1), 'BASIC') * 0.3, 6)
    expect(dealt[0]!.damage).toBeLessThan(price(request(0, false, {}, 2), 'BASIC') * 0.3)
    // 20 x 1.06; the start-of-battle trace is not run in this hand-driven battle.
    expect(battle.party.get('dh').energy).toBeCloseTo(21.2, 8)
  })

  it('CRIT Rate 18% comes from Fribbels alone', () => {
    const { battle } = battleOf()
    const without = kernel.actionDamage({ ...request(0, false, {}, 0), attacker: { ...unit(0, false), lightConeId: '23024' } }).stats.CR
    expect(battle.combatStats('dh').CR - without).toBeCloseTo(0.18, 4)
  })
})

describe('whole battles on the standard build, techniques on', () => {
  const policy: Rule[] = [
    { unit: 'dh', use: 'ultimate', when: [] },
    { unit: 'dh', use: 'skill', when: [{ what: 'dh.available_points', min: 1 }] },
    { unit: 'dh', use: 'basic', when: [] },
  ]
  it.each([1, 3, 5].flatMap((enemies) => [[enemies, false], [enemies, true]] as const))('%i enemies, Affinitive Eidolon %s', (enemies, ex) => {
    const { battle, actions } = battleOf({ ex, enemies, policy, cycles: 5, techniques: true })
    const result = battle.run()
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(Number.isFinite(result.totalDamage)).toBe(true)
    const names = actions.map((a) => a.action)
    expect(names).toContain('fulgurant_leap')
    expect(names).toContain('ultimate')
    expect(names.includes('affinitive_follow_up')).toBe(ex)
  })

  it('the Affinitive Eidolon raises the damage of the same rotation', () => {
    const total = (ex: boolean) => battleOf({ ex, policy, cycles: 5, techniques: true }).battle.run().totalDamage
    expect(total(true)).toBeGreaterThan(total(false) * 1.2)
  })
})
