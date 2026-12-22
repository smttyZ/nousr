import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { Serval, servalScalings, SHOCK } from './serval'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% ATK on every ability. */
const kernel: DamageKernel = {
  actionDamage() {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, DOT: hit, EXTRA: hit, BREAK: [{ damage: 100 }] }, { ...ZERO_STATS, ATK: 3000 })
  },
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 100,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, kit: Kit, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  enemies?: number
  levels?: LevelView
  energyRegen?: number
}

function setup(options: Options = {}) {
  const { eidolon = 0, enemies = 1, levels, energyRegen, ...overrides } = options
  const se = member('se', Serval, eidolon)
  if (energyRegen !== undefined) se.stats.energyRegen = energyRegen
  if (levels) se.levels = levels
  const battle = new Battle({
    members: [se, member('ally', Ally)],
    policy: [],
    profile: { ...profile, toughness: 1000 },
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const attacks: EngineEvents['attackResolved'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  const instance = battle.member('se').instance
  const use = (name: string) => instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('se', 100)
    use('ultimate')
  }
  const energy = () => battle.party.get('se').energy
  let serial = 100
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const turns = (enemy = 'enemy1') => battle.timeline.modifiers.get(enemy, `${SHOCK}:se`)?.turnsLeft ?? 0
  const of = (ability: string, enemy?: string) =>
    dealt.filter((d) => d.ability === ability && (enemy === undefined || d.enemy === enemy)).reduce((sum, d) => sum + d.damage, 0)
  return { battle, dealt, attacks, instance, use, ult, energy, turn, turns, of }
}

/** The primary target and the others. */
const primary = (t: ReturnType<typeof setup>) => t.battle.primary

describe('Serval: values from the in-game text', () => {
  it('scalings by eidolon', () => {
    expect(servalScalings(0)).toEqual({ basic: 1, skillMain: 1.4, skillAdjacent: 0.6, dot: 1.04, ult: 1.8, talent: 0.72 })
    expect(servalScalings(3)).toEqual({ basic: 1.1, skillMain: 1.54, skillAdjacent: 0.66, dot: 1.144, ult: 1.8, talent: 0.72 })
    expect(servalScalings(5)).toMatchObject({ ult: 1.944, talent: 0.792 })
  })

  it('Basic ATK: 1000, +20 energy, +1 Skill Point, 30 toughness, no Talent without Shock', () => {
    const t = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    t.use('basic')
    expect(t.of('BASIC')).toBeCloseTo(1000)
    expect(t.of('EXTRA')).toBe(0)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.attacks[0]!.parts).toHaveLength(1)
    expect(t.attacks[0]!.parts[0]!.toughness).toBe(30)
  })

  it('Skill: blast, -1 point, +30 energy, Shocks the three it hits, and the Talent follows on them', () => {
    const t = setup({ enemies: 5 })
    t.use('skill')
    expect(t.of('SKILL')).toBeCloseTo(1400 + 2 * 600)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBe(30)
    expect(t.battle.enemies.ids.map((id) => t.turns(id)).sort()).toEqual([0, 0, 2, 2, 2])
    expect(t.of('EXTRA')).toBeCloseTo(3 * 720)
    expect(t.attacks[0]!.parts[0]).toMatchObject({ toughness: 60, adjacentToughness: 30 })
  })

  it('the Skill itself is priced before its Shock', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => d.ability === 'SKILL' && seen.push(t.instance.attackerState(d.enemy).characterConditionals))
    t.use('skill')
    // Read right after the hit, still before the Shock is applied.
    expect(seen).toEqual([{ targetShocked: false, enemyDefeatedBuff: false }])
    expect(t.instance.attackerState('enemy1').characterConditionals!.targetShocked).toBe(true)
  })

  it('Shock: 1040 at the start of the enemy\'s turn, twice, then gone', () => {
    const t = setup()
    t.use('skill')
    t.turn('enemy1')
    expect(t.of('DOT')).toBeCloseTo(1040)
    expect(t.turns()).toBe(1)
    t.turn('enemy1')
    expect(t.of('DOT')).toBeCloseTo(2080)
    expect(t.turns()).toBe(0)
  })

  it('the Shock counts down at the start of the enemy turn', () => {
    const t = setup()
    t.use('skill')
    t.battle.timeline.modifiers.tick({ unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 }, 'turnStart')
    expect(t.turns()).toBe(1)
  })

  it('Ultimate: 1800 to all, 60 toughness, extends her Shock by 2, does not Shock without E4', () => {
    const t = setup({ enemies: 3 })
    t.use('skill')
    t.ult()
    expect(t.of('ULT')).toBeCloseTo(3 * 1800)
    expect(t.energy()).toBe(5)
    expect(t.turns(primary(t))).toBe(4)
    expect(t.attacks.find((a) => a.ability === 'ULT')!.parts[0]!.toughness).toBe(60)
    const bare = setup()
    bare.ult()
    expect(bare.turns()).toBe(0)
  })

  it('Talent: another character\'s Shock counts, and no Talent after an ally\'s action', () => {
    const t = setup()
    t.battle.dots.define('ally.shock', { types: ['shock'], deal: () => 0 })
    t.battle.applyDebuff({ id: 'ally.shock', target: 'enemy1', source: 'ally' })
    t.battle.performAction('ally', 'basic', 'basic', () => {})
    expect(t.of('EXTRA')).toBe(0)
    t.use('basic')
    expect(t.of('EXTRA')).toBeCloseTo(720)
    // Her Ultimate does not extend it.
    t.ult()
    expect(t.battle.timeline.modifiers.get('enemy1', 'ally.shock')!.turnsLeft).toBeUndefined()
  })

  it('the Talent weighs an uncertain Shock by its chance', () => {
    const t = setup({ eidolon: 2 })
    t.battle.dots.define('ally.shock', { types: ['shock'], deal: () => 0 })
    t.battle.applyDebuff({ id: 'ally.shock', target: 'enemy1', source: 'ally', chance: 0.5 })
    t.use('basic')
    expect(t.of('EXTRA')).toBeCloseTo(360)
    expect(t.energy()).toBeCloseTo(20 * 1 + 4 * 0.5)
  })

  it('B2: 15 energy at the start of battle, not when locked', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    expect(t.energy()).toBe(15)
    const table = loadLevelTable('1103', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    const locked = setup({ levels: new LevelView(table, levels, 0) })
    locked.instance.onBattleStart!({ techniques: false })
    expect(locked.energy()).toBe(0)
  })

  it('technique: 3 turns of 500, replaced by a Skill Shock', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: true })
    expect(t.turns()).toBe(3)
    t.turn('enemy1')
    expect(t.of('DOT')).toBeCloseTo(500)
    t.use('skill')
    expect(t.turns()).toBe(2)
    t.turn('enemy1')
    expect(t.of('DOT')).toBeCloseTo(1540)
  })
})

describe('Serval: eidolons', () => {
  it('E1: 60% of the Basic ATK on a random adjacent enemy, split with its toughness', () => {
    const t = setup({ eidolon: 1, enemies: 3 })
    t.use('basic')
    expect(t.of('BASIC')).toBeCloseTo(1000 + 600)
    const parts = t.attacks[0]!.parts
    expect(parts.map((p) => p.toughness)).toEqual([30, 15, 15])
    expect(parts[1]!.random).toMatchObject({ hits: 1, chance: 0.5 })
    const lone = setup({ eidolon: 1 })
    lone.use('basic')
    expect(lone.of('BASIC')).toBeCloseTo(1000)
    const e0 = setup({ enemies: 3 })
    e0.use('basic')
    expect(e0.of('BASIC')).toBeCloseTo(1000)
  })

  it('E2: 4 energy for each enemy the Talent hits, with Energy Regeneration Rate', () => {
    const t = setup({ eidolon: 2, enemies: 3, energyRegen: 0.5 })
    t.use('skill')
    expect(t.energy()).toBeCloseTo((30 + 3 * 4) * 1.5)
    const below = setup({ eidolon: 1, enemies: 3 })
    below.use('skill')
    expect(below.energy()).toBe(30)
  })

  it('E4: the Ultimate Shocks the others before the hit and extends them too', () => {
    const t = setup({ eidolon: 4, enemies: 3 })
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => d.ability === 'ULT' && seen.push(t.instance.attackerState(d.enemy).characterConditionals!.targetShocked))
    t.ult()
    expect(seen).toEqual([true, true, true])
    for (const id of t.battle.enemies.ids) expect(t.turns(id)).toBe(4)
    expect(t.of('EXTRA')).toBeCloseTo(3 * 720)
  })

  it('E4: an uncertain Shock is topped up only by the chance it was missing', () => {
    const t = setup({ eidolon: 4 })
    t.battle.dots.define('ally.shock', { types: ['shock'], deal: () => 0 })
    t.battle.applyDebuff({ id: 'ally.shock', target: 'enemy1', source: 'ally', chance: 0.25 })
    t.ult()
    expect(t.battle.timeline.modifiers.get('enemy1', `${SHOCK}:se`)!.chance).toBeCloseTo(0.75)
  })

  it('E4: an enemy Shocked by someone else gets none of hers', () => {
    const t = setup({ eidolon: 4 })
    t.battle.dots.define('ally.shock', { types: ['shock'], deal: () => 0 })
    t.battle.applyDebuff({ id: 'ally.shock', target: 'enemy1', source: 'ally' })
    t.ult()
    expect(t.turns()).toBe(0)
  })
})
