import { describe, expect, it } from 'vitest'
import { Battle, FROZEN } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { isDefDownState } from '../equipment/defDownStates'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { E2_DEF_DOWN, E6_DMG, Misha, mishaScalings } from './misha'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% ATK on every ability. */
const kernel: DamageKernel = {
  actionDamage(_request: DamageRequest) {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, EXTRA: hit, BREAK: [{ damage: 100 }] }, { ...ZERO_STATS, ATK: 3000 })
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
  controlRes?: number
  levels?: LevelView
  energyRegen?: number
}

function setup(options: Options = {}) {
  const { eidolon = 0, enemies = 1, controlRes = 0, levels, energyRegen, ...overrides } = options
  const mi = member('mi', Misha, eidolon)
  if (energyRegen !== undefined) mi.stats.energyRegen = energyRegen
  if (levels) mi.levels = levels
  const battle = new Battle({
    members: [mi, member('ally', Ally)],
    policy: [],
    profile: { ...profile, controlRes, toughness: 1000 },
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const attacks: EngineEvents['attackResolved'][] = []
  const skipped: string[] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  battle.timeline.bus.on('enemyTurnSkipped', ({ enemy }) => skipped.push(enemy))
  const instance = battle.member('mi').instance
  const use = (name: string) => instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('mi', 100)
    use('ultimate')
  }
  const hits = () => instance.quantities!.ult_hits!() as number
  const energy = () => battle.party.get('mi').energy
  const state = (enemy = 'enemy1') => instance.attackerState(enemy).characterConditionals!
  /** Hits of the last Ultimate: the single first hit and the bounce. */
  const ultHits = () => {
    const parts = attacks.filter((a) => a.ability === 'ULT').at(-1)!.parts
    return 1 + (parts[1]!.shape === 'bounce' ? parts[1]!.hits : 0)
  }
  let serial = 100
  /** turnStart, countdown, (an enemy's turn), turnEnd, countdown. */
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    if (battle.enemies.has(unit)) battle.enemies.takeTurn(info)
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const held = (enemy: string, id: string) => battle.timeline.modifiers.get(enemy, id)
  return { battle, dealt, attacks, skipped, instance, use, ult, hits, energy, state, ultHits, turn, held }
}

const total = (d: EngineEvents['damageDealt'][], ability: string) => d.filter((x) => x.ability === ability).reduce((s, x) => s + x.damage, 0)
const def = `${E2_DEF_DOWN}:mi`

/** The primary target and the other enemy, of two. */
const roles = (t: ReturnType<typeof setup>) => {
  const main = t.battle.primary
  return [main, main === 'enemy1' ? 'enemy2' : 'enemy1'] as const
}

describe('Misha: values from the in-game text', () => {
  it('scalings by eidolon', () => {
    expect(mishaScalings(0)).toEqual({ basic: 1, skillMain: 2, skillAdjacent: 0.8, ultHit: 0.6, frozen: 0.3, talentEnergy: 2 })
    expect(mishaScalings(3)).toEqual({ basic: 1.1, skillMain: 2, skillAdjacent: 0.8, ultHit: 0.648, frozen: 0.324, talentEnergy: 2 })
    expect(mishaScalings(5)).toEqual({ basic: 1.1, skillMain: 2.2, skillAdjacent: 0.88, ultHit: 0.648, frozen: 0.324, talentEnergy: 2.2 })
  })

  it('Basic ATK: 1000, +20 energy, +1 Skill Point, 30 toughness', () => {
    const t = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    t.use('basic')
    expect(total(t.dealt, 'BASIC')).toBeCloseTo(1000)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.attacks[0]!.parts[0]!.toughness).toBe(30)
  })

  it('Skill: blast 2000 / 800, -1 point, 30 + 2 energy, +2 hits (its own and the Talent\'s)', () => {
    const t = setup({ enemies: 3 })
    t.use('skill')
    expect(total(t.dealt, 'SKILL')).toBeCloseTo(3600)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBe(32)
    expect(t.hits()).toBe(5)
    expect(t.attacks[0]!.parts[0]).toMatchObject({ toughness: 60, adjacentToughness: 30 })
  })

  it('Talent: points an ally consumes add hits and energy, raised by Energy Regeneration Rate; gains do not', () => {
    const t = setup({ energyRegen: 0.5 })
    t.battle.spendSkillPoints(2, 'ally')
    expect(t.hits()).toBe(5)
    expect(t.energy()).toBeCloseTo(6)
    t.battle.gainSkillPoints(2, 'ally')
    expect(t.hits()).toBe(5)
  })

  it('a downed Misha stores nothing', () => {
    const t = setup()
    ;(t.battle.party.get('mi') as { downed: boolean }).downed = true
    t.battle.spendSkillPoints(2, 'ally')
    expect(t.hits()).toBe(3)
  })

  it('stored hits cap at 10, and reset after the Ultimate', () => {
    const t = setup({ start: { energy: 0, skillPoints: 5, techniques: false } })
    t.battle.raiseMaxSkillPoints('test', 10)
    t.battle.gainSkillPoints(10, 'ally')
    t.battle.spendSkillPoints(12, 'ally')
    expect(t.hits()).toBe(10)
    t.ult()
    expect(t.ultHits()).toBe(10)
    expect(t.hits()).toBe(3)
  })

  it('Ultimate: 3 hits of 600, 5 energy after spending 100, toughness 30 then 15 per hit', () => {
    const t = setup()
    t.ult()
    expect(total(t.dealt, 'ULT')).toBeCloseTo(1800)
    expect(t.energy()).toBe(5)
    expect(t.attacks[0]!.parts).toMatchObject([{ toughness: 30 }, { toughness: 15, hits: 2 }])
    expect(t.battle.enemies.profile.toughness).toBe(1000)
  })

  it('E4 adds 6 points a hit; E3 raises the hit', () => {
    const t = setup({ eidolon: 4 })
    t.ult()
    // E1: +1 hit for the one enemy, 4 hits of 0.648 + 0.06.
    expect(total(t.dealt, 'ULT')).toBeCloseTo(4 * 708)
  })

  it('E1: +1 hit per enemy, at most 5, inside the cap of 10', () => {
    const three = setup({ eidolon: 1, enemies: 3 })
    three.ult()
    expect(three.ultHits()).toBe(6)
    const seven = setup({ eidolon: 1, enemies: 7 })
    seven.ult()
    expect(seven.ultHits()).toBe(8)
    const full = setup({ eidolon: 1, enemies: 5 })
    full.battle.spendSkillPoints(5, 'ally')
    full.ult()
    expect(full.ultHits()).toBe(10)
  })

  it('technique: +2 hits on the first Ultimate, only when used', () => {
    const on = setup({ start: { energy: 0, skillPoints: 5, techniques: true } })
    on.instance.onBattleStart!({ techniques: true })
    expect(on.hits()).toBe(5)
    const off = setup()
    off.instance.onBattleStart!({ techniques: false })
    expect(off.hits()).toBe(3)
  })

  it('the hit count in progress is what the kernel is told, then the stored count', () => {
    const t = setup()
    t.battle.spendSkillPoints(2, 'ally')
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.state().ultHitsOnTarget))
    t.ult()
    expect(seen[0]).toBe(5)
    expect(t.state().ultHitsOnTarget).toBe(3)
  })
})

describe('Misha: Freeze', () => {
  it('the hit enemy is Frozen before the damage, skips its turn and takes 300 at its start', () => {
    const t = setup()
    const frozenAtHit: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => d.ability === 'ULT' && frozenAtHit.push(t.state().enemyFrozen))
    t.ult()
    expect(frozenAtHit).toEqual([true])
    expect(t.battle.enemies.isFrozen('enemy1')).toBe(true)
    t.turn('enemy1')
    expect(total(t.dealt, 'EXTRA')).toBeCloseTo(300)
    expect(t.skipped).toEqual(['enemy1'])
    expect(t.held('enemy1', FROZEN)).toBeUndefined()
    t.turn('enemy1')
    expect(total(t.dealt, 'EXTRA')).toBeCloseTo(300)
  })

  it('a later Freeze from someone else does not carry his Frozen DMG', () => {
    const t = setup()
    t.ult()
    t.turn('enemy1')
    t.battle.applyDebuff({ id: FROZEN, target: 'enemy1', source: 'ally' })
    t.turn('enemy1')
    expect(total(t.dealt, 'EXTRA')).toBeCloseTo(300)
  })

  it('B3 off: the Freeze gives no CRIT DMG switch', () => {
    const levels = maxLevels(loadLevelTable('1312', 0)!, 0)
    levels.majorTraces = [true, true, false]
    const t = setup({ levels: new LevelView(loadLevelTable('1312', 0)!, levels, 0) })
    t.ult()
    expect(t.state().enemyFrozen).toBe(false)
  })

  it('random hits: the other enemy is Frozen with q = 1 - 0.5^2, weighted, but not skipped', () => {
    const t = setup({ enemies: 2 })
    const [main, other] = roles(t)
    t.ult()
    expect(t.held(main, FROZEN)!.chance).toBe(1)
    expect(t.held(other, FROZEN)!.chance).toBeCloseTo(0.75)
    expect(t.battle.enemies.isFrozen(other)).toBe(false)
    t.turn(other)
    expect(t.dealt.filter((d) => d.ability === 'EXTRA').map((d) => d.damage)).toEqual([expect.closeTo(225)])
  })

  it('an enemy with Control RES is never Frozen', () => {
    const t = setup({ controlRes: 0.5 })
    t.ult()
    expect(t.held('enemy1', FROZEN)).toBeUndefined()
    expect(t.battle.enemies.isFrozen('enemy1')).toBe(false)
    t.turn('enemy1')
    expect(total(t.dealt, 'EXTRA')).toBe(0)
  })

  it('a Break during the Ultimate keeps its certain Freeze on a random-hit enemy', () => {
    const t = setup({ enemies: 2, profile: { ...profile, toughness: 10 } })
    const [main, other] = roles(t)
    t.ult()
    expect(t.battle.enemies.isFrozen(other)).toBe(true)
    expect(t.held(other, FROZEN)!.chance).toBe(1)
  })

  it('a downed Misha deals no Frozen DMG', () => {
    const t = setup()
    t.ult()
    ;(t.battle.party.get('mi') as { downed: boolean }).downed = true
    t.turn('enemy1')
    expect(total(t.dealt, 'EXTRA')).toBe(0)
  })
})

describe('Misha: eidolons 2 and 6, trace B2', () => {
  it('E2: DEF down for 3 enemy turns, on while the hits are priced, weighted afterwards', () => {
    const t = setup({ eidolon: 2, enemies: 2 })
    const [main, other] = roles(t)
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => d.enemy === other && seen.push(t.state(other).e2DefReduction))
    t.ult()
    expect(seen).toEqual([true])
    // E1 gives 2 hits more on 2 enemies: 5 hits, 4 random.
    expect(t.held(other, def)!.chance).toBeCloseTo(1 - 0.5 ** 4)
    expect(t.held(main, def)!.chance).toBe(1)
    expect(isDefDownState(t.held(main, def)!)).toBe(true)
    expect(t.instance.teammateState(t.battle.member('ally'), main).characterConditionals).toEqual({ e2DefReduction: true })
    t.turn(main)
    t.turn(main)
    expect(t.held(main, def)).toBeDefined()
    t.turn(main)
    expect(t.held(main, def)).toBeUndefined()
  })

  it('E2: an earlier chance on a random-hit enemy combines with the new one', () => {
    const t = setup({ eidolon: 2, enemies: 2 })
    const [main, other] = roles(t)
    t.ult()
    t.ult()
    expect(t.held(other, def)!.chance).toBeCloseTo(1 - (0.5 ** 4) ** 2)
  })

  it('below E2: no DEF down', () => {
    const t = setup()
    t.ult()
    expect(t.held('enemy1', def)).toBeUndefined()
  })

  it('E6: DMG up from the Ultimate to the end of his turn; the next Skill gives a point back, once', () => {
    const t = setup({ eidolon: 6 })
    const boosted: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => d.ability === 'ULT' && boosted.push(t.state().e6UltDmgBoost))
    t.ult()
    expect(boosted).toEqual([true])
    expect(t.held('mi', `${E6_DMG}:mi`)).toBeDefined()
    t.turn('mi')
    expect(t.state().e6UltDmgBoost).toBe(false)
    const before = t.battle.skillPoints
    t.use('skill')
    expect(t.battle.skillPoints).toBe(before)
    t.use('skill')
    expect(t.battle.skillPoints).toBe(before - 1)
  })

  it('E6 used during his own turn ends with that turn', () => {
    const t = setup({ eidolon: 6 })
    const info: TurnInfo = { unit: 'mi', serial: 1, index: 1, at: 0, cycle: 1 }
    // The engine counts a modifier's application turn from the timeline's turn in progress.
    ;(t.battle.timeline as unknown as { active?: TurnInfo }).active = info
    t.ult()
    t.battle.timeline.modifiers.tick(info, 'turnEnd')
    expect(t.state().e6UltDmgBoost).toBe(false)
  })

  it('below E6: the Skill costs a point after the Ultimate', () => {
    const t = setup()
    t.ult()
    t.use('skill')
    expect(t.battle.skillPoints).toBe(4)
  })

  it('B2: +60% Effect Hit Rate only while the Ultimate is priced', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.instance.attackerState('enemy1').injectedBuffs))
    t.ult()
    expect(seen[0]).toEqual([{ stat: 'EFFECT_HIT_RATE', value: 0.6, target: 'self' }])
    expect(t.instance.attackerState('enemy1').injectedBuffs).toEqual([])
  })
})
