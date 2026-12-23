import { beforeAll, describe, expect, it } from 'vitest'
import { Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle, FROZEN } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ASecretVow } from '../../equipment/aSecretVow'
import { BelobogOfTheArchitects } from '../../equipment/belobogOfTheArchitects'
import { DayOneOfMyNewLife } from '../../equipment/dayOneOfMyNewLife'
import type { MemberEquipment } from '../../equipment/equipment'
import { SleepLikeTheDead } from '../../equipment/sleepLikeTheDead'
import { Arlan, arlanScalings } from '../../kits/arlan'
import type { Kit } from '../../kits/kit'
import { March7th, march7thScalings } from '../../kits/march7th'
import { Yanqing, yanqingScalings } from '../../kits/yanqing'
import { loadLevelTable, LevelView, maxLevels } from '../../levels/levels'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, DamageRequest, ExtraHit, InjectedBuff, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Yanqing, March 7th (Preservation) and Arlan, their three light cones and Belobog of the Architects through the real
 * kernel: what NouSR deals is what Fribbels prices for the state the text gives, and each passive is counted once.
 */

const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const unit = (characterId: string, lightConeId: string, eidolon = 0, superimposition = 1): KernelUnit => ({ characterId, lightConeId, eidolon, superimposition })
const standard = (u: KernelUnit): BenchmarkBuild =>
  resolveStandardBuild(loadStandardBuild(u.characterId, 0), { spd: (b) => kernel.basicStats(u, b).SPD }).build

interface Options {
  eidolon?: number
  enemies?: number
  techniques?: boolean
  levels?: LevelView
  build?: BenchmarkBuild
}

function battleOf(kit: Kit, equipment: MemberEquipment, options: Options = {}) {
  const u = unit(kit.characterId, equipment.lightCone!.id, options.eidolon ?? 0)
  const build = options.build ?? standard(u)
  const basic = kernel.basicStats(u, build)
  const setup: MemberSetup = {
    key: 'me',
    kit,
    eidolon: u.eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: basic.HP, def: basic.DEF, baseSpd: 100 },
    kernel: { unit: u, build },
    equipment,
    ...(options.levels && { levels: options.levels }),
  }
  const count = options.enemies ?? 1
  const techniques = options.techniques ?? false
  const battle = new Battle({ members: [setup], policy: [], profile, enemyCount: count, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques }, kernel })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.member('me').instance.onBattleStart!({ techniques })
  /** The damage of one kernel ability that `body` deals. */
  const measure = (ability: string, body: () => void) => {
    const before = dealt.length
    body()
    return dealt.slice(before).filter((d) => d.ability === ability).reduce((sum, d) => sum + d.damage, 0)
  }
  const use = (name: string, target?: string) => battle.member('me').instance.actions[name]!.use(target)
  const ult = () => {
    battle.party.setEnergy('me', kit.maxEnergy)
    use('ultimate')
  }
  const enemyTurn = (enemy = battle.primary) => battle.timeline.bus.emit('turnStart', { unit: enemy, serial: 900, index: 1, at: 0, cycle: 1 })

  const request = (
    characterConditionals: Record<string, boolean | number>,
    more: { lc?: Record<string, boolean | number>, injected?: InjectedBuff[], extraHits?: ExtraHit[] } = {},
  ): DamageRequest => ({
    attacker: { ...u, characterConditionals, ...(more.lc && { lightConeConditionals: more.lc }) },
    teammates: [],
    build,
    enemy: { count, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
    ...(more.injected && { injectedBuffs: more.injected }),
    ...(more.extraHits && { extraHits: more.extraHits }),
  })
  return { battle, unit: u, build, measure, use, ult, enemyTurn, request }
}
const price = (r: DamageRequest, ability: string, hit = 0) => kernel.actionDamage(r).hits[ability]![hit]!
const additional = (id: string): ExtraHit => ({ id, damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 })

// ------------------------------------------------------------------ Yanqing

const sleep: MemberEquipment = { lightCone: SleepLikeTheDead, sets: [] }
const yqState = (more: Partial<Record<'ultBuffActive' | 'soulsteelBuffActive', boolean>> = {}) =>
  ({ ultBuffActive: false, soulsteelBuffActive: false, critSpdBuff: false, e1TargetFrozen: false, e4CurrentHp80: true, ...more })
const noCrit = { missedCritCrBuff: false }
const yqHits = [additional('yanqing.frozen'), additional('yanqing.e1')]

describe('Yanqing through the real kernel', () => {
  for (const eidolon of [0, 1, 3, 4, 5, 6]) {
    it(`E${eidolon}: Basic, Skill with B1`, () => {
      const s = yanqingScalings(eidolon)
      for (const [action, ability, multiple] of [['basic', 'BASIC', s.basic], ['skill', 'SKILL', s.skill]] as const) {
        const t = battleOf(Yanqing, sleep, { eidolon })
        const r = t.request(yqState(), { lc: noCrit })
        const main = price(r, ability, 0)
        const b1 = price(r, ability, 1)
        expect(main.scaling).toBeCloseTo(multiple, 9)
        expect(b1.scaling).toBeCloseTo(0.3, 9)
        expect(t.measure(ability, () => t.use(action))).toBeCloseTo(main.damage + b1.damage, 4)
      }
    })

    it(`E${eidolon}: Ultimate and Follow-Up in Soulsteel Sync, and the Frozen DMG`, () => {
      const s = yanqingScalings(eidolon)
      // A certain CRIT wearer is not needed: the Skill's own chance of no CRIT is priced, so no light cone trigger here.
      const t = battleOf(Yanqing, { lightCone: { ...SleepLikeTheDead, create: () => ({ attackerState: () => ({ lightConeConditionals: noCrit }) }) }, sets: [] }, { eidolon })
      t.use('skill')
      const fua = t.request(yqState({ soulsteelBuffActive: true }), { lc: noCrit, extraHits: yqHits })
      expect(price(fua, 'FUA').scaling).toBeCloseTo(s.followUp, 9)
      expect(t.measure('FUA', () => t.use('basic'))).toBeCloseTo(s.chance * (price(fua, 'FUA').damage + price(fua, 'FUA', 1).damage), 4)
      expect(t.measure('EXTRA', () => t.enemyTurn())).toBeCloseTo(s.frozen * s.chance * price(fua, 'EXTRA').damage, 4)
      const ulted = t.request(yqState({ soulsteelBuffActive: true, ultBuffActive: true }), { lc: noCrit, extraHits: yqHits })
      expect(price(ulted, 'ULT').scaling).toBeCloseTo(s.ult, 9)
      // The Frozen enemy also gets E1's extra hit, under its own ability.
      expect(t.measure('ULT', () => t.ult())).toBeCloseTo(price(ulted, 'ULT').damage + price(ulted, 'ULT', 1).damage, 4)
    })
  }

  it('the Technique adds 30% DMG', () => {
    const t = battleOf(Yanqing, sleep, { techniques: true })
    const r = t.request(yqState(), { lc: noCrit, injected: [{ stat: 'DMG_PERCENT', value: 0.3, target: 'self' }] })
    expect(t.measure('BASIC', () => t.use('basic'))).toBeCloseTo(price(r, 'BASIC').damage + price(r, 'BASIC', 1).damage, 4)
  })

  for (const enemies of [1, 3, 5]) {
    it(`${enemies} enemies: the Skill is single target`, () => {
      const t = battleOf(Yanqing, sleep, { enemies, techniques: true })
      const r = t.request(yqState(), { lc: noCrit, injected: [{ stat: 'DMG_PERCENT', value: 0.3, target: 'self' }] })
      expect(t.measure('SKILL', () => t.use('skill'))).toBeCloseTo(price(r, 'SKILL').damage + price(r, 'SKILL', 1).damage, 4)
    })
  }

  it('Sleep Like the Dead: Fribbels has the CRIT DMG, NouSR switches the CRIT Rate by the chance of a non-CRIT', () => {
    const t = battleOf(Yanqing, sleep)
    const off = kernel.actionDamage(t.request(yqState(), { lc: noCrit }))
    const on = kernel.actionDamage(t.request(yqState(), { lc: { missedCritCrBuff: true } }))
    expect(on.stats.CR - off.stats.CR).toBeCloseTo(0.36, 5)
    const s5 = kernel.actionDamage({ ...t.request(yqState(), { lc: noCrit }), attacker: { ...t.unit, superimposition: 5, characterConditionals: yqState() } })
    expect(s5.stats.CD - off.stats.CD).toBeCloseTo(0.2, 5)
    // Three hits of the Basic; then the next Skill is priced over both states.
    const p = 1 - Math.min(1, off.stats.CR) ** 3
    t.use('basic')
    const damage = (r: typeof off) => r.hits.SKILL![0]!.damage + r.hits.SKILL![1]!.damage
    expect(p).toBeGreaterThan(0)
    expect(t.measure('SKILL', () => t.use('skill'))).toBeCloseTo(p * damage(on) + (1 - p) * damage(off), 4)
  })
})

// ------------------------------------------------------------------ March 7th

const dayOne: MemberEquipment = { lightCone: DayOneOfMyNewLife, sets: [{ module: BelobogOfTheArchitects, pieces: 2 }] }
const marchHits = [additional('march7th.frozen')]

describe('March 7th through the real kernel', () => {
  for (const eidolon of [0, 3, 4, 5]) {
    it(`E${eidolon}: Basic, Ultimate, Frozen DMG and Counter`, () => {
      const s = march7thScalings(eidolon)
      const t = battleOf(March7th, dayOne, { eidolon, enemies: 3 })
      const r = t.request({}, { extraHits: marchHits })
      expect(price(r, 'BASIC').scaling).toBeCloseTo(s.basic, 9)
      expect(t.measure('BASIC', () => t.use('basic'))).toBeCloseTo(price(r, 'BASIC').damage, 4)
      expect(price(r, 'ULT').scaling).toBeCloseTo(s.ult, 9)
      expect(t.measure('ULT', () => t.ult())).toBeCloseTo(3 * price(r, 'ULT').damage, 4)
      expect(t.measure('EXTRA', () => t.enemyTurn())).toBeCloseTo(s.frozen * price(r, 'EXTRA').damage, 4)
      expect(t.battle.presence(t.battle.primary, FROZEN)).toBe(1)
      // Fribbels' Counter is ATK plus, from E4, 30% of DEF.
      expect(price(r, 'FUA').scaling).toBeCloseTo(s.counter + (eidolon >= 4 ? 0.3 : 0), 9)
      t.use('skill', 'me')
      const counter = t.measure('FUA', () => {
        t.battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: 'strike' } as never)
        t.battle.timeline.bus.emit('allyHit', { unit: 'me', enemy: 'enemy1', attack: 'strike', hits: 1, damage: 0 })
      })
      expect(counter).toBeCloseTo(price(r, 'FUA').damage, 4)
    })
  }

  it('E4 with a lowered talent: only the ATK part of the Counter drops', () => {
    const table = loadLevelTable('1001', 0)!
    const levels = maxLevels(table, 4)
    levels.abilities.talent = 6
    const t = battleOf(March7th, dayOne, { eidolon: 4, levels: new LevelView(table, levels, 4) })
    const r = kernel.actionDamage(t.request({}, { extraHits: marchHits }))
    const { ATK, DEF } = r.stats
    t.use('skill', 'me')
    const counter = t.measure('FUA', () => {
      t.battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: 'strike' } as never)
      t.battle.timeline.bus.emit('allyHit', { unit: 'me', enemy: 'enemy1', attack: 'strike', hits: 1, damage: 0 })
    })
    const level6 = table.abilities.talent!.skills['100104']!.levels[5]![0]!
    expect(level6).toBeLessThan(1)
    expect(counter / r.hits.FUA![0]!.damage).toBeCloseTo((level6 * ATK + 0.3 * DEF) / (ATK + 0.3 * DEF), 6)
  })

  for (const enemies of [1, 3, 5]) {
    it(`${enemies} enemies with the Technique: one is Frozen at the start, the Ultimate hits all`, () => {
      const t = battleOf(March7th, dayOne, { enemies, techniques: true })
      const r = t.request({}, { extraHits: marchHits })
      expect(t.battle.enemies.ids.filter((id) => t.battle.enemies.isFrozen(id))).toEqual([t.battle.primary])
      expect(t.measure('EXTRA', () => t.enemyTurn())).toBeCloseTo(0.5 * price(r, 'EXTRA').damage, 4)
      expect(t.measure('ULT', () => t.ult())).toBeCloseTo(enemies * price(r, 'ULT').damage, 4)
    })
  }

  it('Day One and Belobog: Fribbels adds their DEF, Belobog twice over at 50% Effect Hit Rate', () => {
    const u = unit('1001', '21002')
    const base = standard(u)
    const def = (ornamentSet: string, rolls: number, superimposition = 1) =>
      kernel.basicStats({ ...u, superimposition }, { ...base, ornamentSet, body: Stats.EHR, substatRolls: { [Stats.EHR]: rolls } })
    expect(def('', 0, 5).DEF).toBeGreaterThan(def('', 0, 1).DEF)
    const combat = (ornamentSet: string, rolls: number) =>
      kernel.actionDamage({ attacker: u, teammates: [], build: { ...base, ornamentSet, body: Stats.EHR, substatRolls: { [Stats.EHR]: rolls } } }).stats
    const belobog = 'Belobog of the Architects'
    expect(combat(belobog, 0).EHR).toBeLessThan(0.5)
    expect(combat(belobog, 6).EHR).toBeGreaterThanOrEqual(0.5)
    const low = combat(belobog, 0).DEF - combat('', 0).DEF
    const high = combat(belobog, 6).DEF - combat('', 6).DEF
    expect(low).toBeGreaterThan(0)
    expect(high).toBeCloseTo(2 * low, 3)
  })
})

// ------------------------------------------------------------------ Arlan

const vow: MemberEquipment = { lightCone: ASecretVow, sets: [] }
const vowOn = { enemyHpHigherDmgBoost: true }
/** Talent as the script gives it (maximum x missing share), less what Fribbels takes from the slider. */
const pain = (max: number, share: number): InjectedBuff[] => {
  const value = max * (1 - share) - Math.min(max, 1 - share)
  return Math.abs(value) < 1e-9 ? [] : [{ stat: 'DMG_PERCENT', value, target: 'self' }]
}

describe('Arlan through the real kernel', () => {
  for (const eidolon of [0, 1, 3, 5, 6]) {
    it(`E${eidolon}: Basic at full HP, Skill and Ultimate below it`, () => {
      const s = arlanScalings(eidolon)
      const t = battleOf(Arlan, vow, { eidolon, enemies: 3 })
      const full = t.request({ selfCurrentHpPercent: 1 }, { lc: vowOn })
      expect(t.measure('BASIC', () => t.use('basic'))).toBeCloseTo(price(full, 'BASIC').damage, 4)
      const after = t.request({ selfCurrentHpPercent: 0.85 }, { lc: vowOn, injected: pain(s.talent, 0.85) })
      expect(price(after, 'SKILL').scaling).toBeCloseTo(s.skill, 9)
      expect(t.measure('SKILL', () => t.use('skill'))).toBeCloseTo(price(after, 'SKILL').damage, 4)
      t.battle.party.consumeHp('me', 0.45 * t.battle.party.get('me').maxHp)
      const share = t.battle.party.get('me').hp / t.battle.party.get('me').maxHp
      const low = t.request({ selfCurrentHpPercent: share }, { lc: vowOn, injected: pain(s.talent, share) })
      const adjacent = eidolon >= 6 ? 1 : s.ultAdjacent / s.ult
      expect(price(low, 'ULT').scaling).toBeCloseTo(s.ult, 9)
      expect(t.measure('ULT', () => t.ult())).toBeCloseTo((1 + 2 * adjacent) * price(low, 'ULT').damage, 3)
    })
  }

  for (const [enemies, adjacent] of [[1, 0], [3, 2], [5, 2]] as const) {
    it(`${enemies} enemies with the Technique: the Ultimate reaches ${adjacent} adjacent`, () => {
      const t = battleOf(Arlan, vow, { enemies, techniques: true })
      expect(t.battle.enemies.toughness(t.battle.primary)).toBe(profile.toughness - 60)
      const r = t.request({ selfCurrentHpPercent: 1 }, { lc: vowOn })
      expect(t.measure('ULT', () => t.ult())).toBeCloseTo((1 + adjacent * 0.5) * price(r, 'ULT').damage, 4)
    })
  }

  it('A Secret Vow: Fribbels has the DMG, and the extra against an enemy at higher HP% is switched by NouSR', () => {
    const t = battleOf(Arlan, vow)
    const off = price(t.request({ selfCurrentHpPercent: 1 }, { lc: { enemyHpHigherDmgBoost: false } }), 'BASIC').damage
    const on = price(t.request({ selfCurrentHpPercent: 1 }, { lc: vowOn }), 'BASIC').damage
    expect(on).toBeGreaterThan(off)
    expect(t.measure('BASIC', () => t.use('basic'))).toBeCloseTo(on, 4)
  })
})

describe('the draft standard builds', () => {
  it.each([['1209', '23012'], ['1001', '21002'], ['1008', '21012']])('%s loads, resolves and reaches 134 SPD with %s', (id, cone) => {
    const u = unit(id, cone)
    expect(kernel.basicStats(u, standard(u)).SPD).toBeGreaterThanOrEqual(134 - 1e-4)
  })
})
