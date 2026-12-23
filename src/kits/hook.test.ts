import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { BURN, Hook, hookScalings } from './hook'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% ATK. As Fribbels: the Talent is a second hit that exists only against a Burned enemy. */
const kernel: DamageKernel = {
  actionDamage(request) {
    const hit = [{ damage: 1000, scaling: 1 }]
    const burned = request.attacker.characterConditionals?.targetBurned === true
    const withTalent = burned ? [...hit, { damage: 1000, scaling: 1 }] : hit
    return fakeResult({ BASIC: withTalent, SKILL: withTalent, ULT: withTalent, DOT: hit, BREAK: [{ damage: 100 }] }, ZERO_STATS)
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
  stats: { maxHp: 1000, def: 1000, baseSpd: 100 },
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
  const hk = member('hk', Hook, eidolon)
  if (levels) hk.levels = levels
  if (energyRegen !== undefined) hk.stats.energyRegen = energyRegen
  const battle = new Battle({
    members: [hk, member('ally', Ally)],
    policy: [],
    profile: { ...profile, toughness: 10_000 },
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
  const instance = battle.member('hk').instance
  const use = (name: string) => instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('hk', 120)
    use('ultimate')
  }
  const energy = () => battle.party.get('hk').energy
  const hp = () => battle.party.get('hk').hp
  const hurt = () => battle.party.takeDamage('hk', 500, 'enemy1')
  let serial = 100
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const ids = () => battle.enemies.ids
  const turns = (enemy = battle.primary) => battle.timeline.modifiers.get(enemy, `${BURN}:hk`)?.turnsLeft ?? 0
  const chance = (enemy: string) => battle.timeline.modifiers.get(enemy, `${BURN}:hk`)?.chance ?? 0
  const of = (ability: string) => dealt.filter((d) => d.ability === ability).reduce((sum, d) => sum + d.damage, 0)
  const parts = (): readonly HitPart[] => attacks.filter((a) => a.ability !== 'DOT').at(-1)!.parts
  const conditionals = (enemy = battle.primary) => instance.attackerState(enemy).characterConditionals!
  /** The conditionals each attack hit of `ability` was priced with. */
  const priced = (ability: string) => {
    const seen: Record<string, unknown>[] = []
    battle.timeline.bus.on('damageDealt', (d) => d.ability === ability && seen.push(conditionals(d.enemy)))
    return seen
  }
  const enhanced = () => instance.quantities!.enhanced!()
  /** A Burn that is not hers. */
  const allyBurn = (enemy = battle.primary, p = 1) => {
    if (!battle.dots.isDot({ id: 'ally.burn', debuff: true } as never)) battle.dots.define('ally.burn', { types: ['burn'], deal: () => 0 })
    battle.applyDebuff({ id: 'ally.burn', target: enemy, source: 'ally', chance: p })
  }
  return { battle, instance, use, ult, energy, hp, hurt, turn, turns, chance, ids, of, parts, conditionals, priced, enhanced, allyBurn }
}

const locked = (major: [boolean, boolean, boolean]) => {
  const table = loadLevelTable('1109', 0)!
  const levels = maxLevels(table, 0)
  levels.majorTraces = major
  return new LevelView(table, levels, 0)
}

describe('Hook: values from the in-game text', () => {
  it('scalings by eidolon', () => {
    expect(hookScalings(0)).toEqual({ basic: 1, skill: 2.4, dot: 0.65, enhancedMain: 2.8, enhancedAdjacent: 0.8, ult: 4, talent: 1 })
    expect(hookScalings(3)).toEqual({ basic: 1.1, skill: 2.64, dot: 0.715, enhancedMain: 3.08, enhancedAdjacent: 0.88, ult: 4, talent: 1 })
    expect(hookScalings(5)).toMatchObject({ ult: 4.32, talent: 1.1 })
  })

  it('Basic ATK: 1000, +20 energy, +1 Skill Point, 30 toughness, no Talent without a Burn', () => {
    const t = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    t.hurt()
    t.use('basic')
    expect(t.of('BASIC')).toBeCloseTo(1000)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.hp()).toBe(500)
    expect(t.parts()).toHaveLength(1)
    expect(t.parts()[0]!.toughness).toBe(30)
  })

  it('Skill: 2400 on one enemy, then a 2-turn Burn; the fresh Burn gives no Talent', () => {
    const t = setup({ enemies: 3 })
    const seen = t.priced('SKILL')
    t.use('skill')
    expect(t.of('SKILL')).toBeCloseTo(2400)
    expect(t.parts()).toHaveLength(1)
    expect(t.parts()[0]).toMatchObject({ shape: 'single', toughness: 60 })
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.ids().map((id) => t.turns(id)).sort()).toEqual([0, 0, 2])
    expect(seen[0]).toMatchObject({ targetBurned: false, enhancedSkill: false })
  })

  it('Skill needs a Skill Point, the Ultimate 120 energy', () => {
    const t = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(t.instance.actions.skill!.canUse()).toBe(false)
    t.battle.party.setEnergy('hk', 119)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    expect(() => t.use('ultimate')).toThrow(/needs 120 energy/)
  })

  it('Burn: 650 at the start of the enemy\'s turn, twice, then gone', () => {
    const t = setup()
    t.use('skill')
    t.turn('enemy1')
    expect(t.of('DOT')).toBeCloseTo(650)
    expect(t.turns()).toBe(1)
    t.turn('enemy1')
    expect(t.of('DOT')).toBeCloseTo(1300)
    expect(t.turns()).toBe(0)
    expect(t.instance.quantities!.burn_turns!()).toBe(0)
  })

  it('the Burn counts down at the start of the enemy turn', () => {
    const t = setup()
    t.use('skill')
    t.battle.timeline.modifiers.tick({ unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 }, 'turnStart')
    expect(t.turns()).toBe(1)
    expect(t.instance.quantities!.burn_turns!()).toBe(1)
  })

  it('Talent on a Burned enemy: 1000 Additional DMG, +5 energy, 5% HP', () => {
    const t = setup({ energyRegen: 0.2 })
    t.use('skill')
    t.hurt()
    t.use('basic')
    expect(t.of('BASIC')).toBeCloseTo(2000)
    expect(t.energy()).toBeCloseTo((30 + 20 + 5) * 1.2)
    expect(t.hp()).toBe(550)
    expect(t.parts()[1]).toMatchObject({ hit: 1, scaling: 1, additional: true })
    expect(t.conditionals().targetBurned).toBe(true)
  })

  it('anyone\'s Burn counts, by its chance', () => {
    const t = setup()
    t.hurt()
    t.allyBurn('enemy1', 0.5)
    t.use('basic')
    expect(t.of('BASIC')).toBeCloseTo(1500)
    expect(t.energy()).toBeCloseTo(20 + 2.5)
    expect(t.hp()).toBeCloseTo(525)
  })

  it('Trace 1 locked: no heal', () => {
    const t = setup({ levels: locked([false, true, true]) })
    t.hurt()
    t.allyBurn()
    t.use('basic')
    expect(t.hp()).toBe(500)
  })

  it('technique: 3 turns of 500 on every enemy, replaced by a Skill Burn; none without techniques', () => {
    const t = setup({ enemies: 3, eidolon: 2 })
    t.instance.onBattleStart!({ techniques: true })
    expect(t.ids().map((id) => t.turns(id))).toEqual([3, 3, 3])
    t.turn('enemy1')
    expect(t.of('DOT')).toBeCloseTo(500)
    t.use('skill')
    expect(t.turns()).toBe(3)
    t.turn(t.battle.primary)
    expect(t.of('DOT')).toBeGreaterThan(1000)
    const off = setup()
    off.instance.onBattleStart!({ techniques: false })
    expect(off.turns()).toBe(0)
  })
})

describe('Hook: Ultimate and Enhanced Skill', () => {
  it('Ultimate: 4000, toughness 90 in 30/70, energy 5 + 5, the next Skill enhanced', () => {
    const t = setup()
    t.ult()
    expect(t.of('ULT')).toBeCloseTo(4000)
    expect(t.parts()[0]).toMatchObject({ toughness: 90, toughnessHits: [0.3, 0.7] })
    expect(t.energy()).toBe(10)
    expect(t.enhanced()).toBe(true)
    expect(t.turns()).toBe(0)
  })

  it('Trace 3 locked: no extra energy and no advance', () => {
    const t = setup({ levels: locked([true, true, false]) })
    const before = t.battle.timeline.gauge('hk')
    t.ult()
    expect(t.energy()).toBe(5)
    expect(t.battle.timeline.gauge('hk')).toBe(before)
  })

  it('Trace 3: advanced 20% of the action gauge out of her turn', () => {
    const t = setup()
    const before = t.battle.timeline.gauge('hk')
    t.ult()
    expect(t.battle.timeline.gauge('hk')).toBeCloseTo(before - 2000)
  })

  it('Trace 3: wasted on her own turn before she acts, not after', () => {
    const t = setup()
    const gauges: number[] = []
    const gauge = () => gauges.push(t.battle.timeline.gauge('hk'))
    let done = false
    t.battle.timeline.run({
      cycles: 1,
      takeTurn: (turn) => {
        if (turn.unit !== 'hk' || done) return
        done = true
        gauge()
        t.ult()
        gauge()
        t.use('basic')
        t.ult()
        gauge()
      },
    })
    expect(gauges).toEqual([10_000, 10_000, 8000])
  })

  it('Trace 3: the next turn starts afresh: after acting on one turn, the advance is wasted again before acting on the next', () => {
    const t = setup()
    const gauges: number[] = []
    let turns = 0
    t.battle.timeline.run({
      cycles: 2,
      takeTurn: (turn) => {
        if (turn.unit !== 'hk' || ++turns > 2) return
        if (turns === 1) t.use('basic')
        else {
          t.ult()
          gauges.push(t.battle.timeline.gauge('hk'))
        }
      },
    })
    expect(gauges).toEqual([10_000])
  })

  it('Enhanced Skill: 2800 and 800 beside, toughness 60 / 30, Burns the target only, once', () => {
    const t = setup({ enemies: 3 })
    t.ult()
    t.use('skill')
    expect(t.of('SKILL')).toBeCloseTo(2800 + 2 * 800)
    expect(t.parts()[0]).toMatchObject({ shape: 'blast', toughness: 60, adjacentToughness: 30 })
    expect(t.ids().filter((id) => t.turns(id) > 0)).toEqual([t.battle.primary])
    expect(t.enhanced()).toBe(false)
    t.use('skill')
    expect(t.parts()[0]).toMatchObject({ shape: 'single' })
  })

  it('Enhanced Skill: the Talent on every enemy that was Burned', () => {
    const t = setup({ enemies: 3 })
    t.instance.onBattleStart!({ techniques: true })
    t.ult()
    const energy = t.energy()
    t.use('skill')
    expect(t.of('SKILL')).toBeCloseTo(2800 + 2 * 800 + 3 * 1000)
    expect(t.energy()).toBeCloseTo(energy + 30 + 3 * 5)
  })

  it('E1: the enhancedSkill switch is on for that Skill alone', () => {
    const t = setup({ eidolon: 1, enemies: 3 })
    const seen = t.priced('SKILL')
    t.use('skill')
    t.ult()
    t.use('skill')
    t.use('skill')
    expect(seen.map((c) => c.enhancedSkill)).toEqual([false, true, true, true, false])
    expect(t.conditionals().enhancedSkill).toBe(false)
  })

  it('E2: the Skill Burn lasts 3 turns', () => {
    const t = setup({ eidolon: 2 })
    t.use('skill')
    expect(t.turns()).toBe(3)
    const e1 = setup({ eidolon: 1 })
    e1.use('skill')
    expect(e1.turns()).toBe(2)
  })

  it('E4: a Talent trigger Burns the neighbours of the target, as the Skill does', () => {
    const t = setup({ eidolon: 4, enemies: 5 })
    t.allyBurn()
    t.use('basic')
    const beside = t.battle.adjacentEnemies(t.battle.primary)
    expect(beside).toHaveLength(2)
    for (const id of t.ids()) expect(t.turns(id)).toBe(beside.includes(id) ? 3 : 0)
    t.turn(beside[0]!)
    expect(t.of('DOT')).toBeCloseTo(715)
    const e3 = setup({ eidolon: 3, enemies: 5 })
    e3.allyBurn()
    e3.use('basic')
    expect(e3.ids().every((id) => e3.turns(id) === 0)).toBe(true)
  })

  it('E4: an uncertain Burn spreads by its chance', () => {
    const t = setup({ eidolon: 4, enemies: 3 })
    t.allyBurn(t.battle.primary, 0.25)
    t.use('basic')
    for (const id of t.battle.adjacentEnemies(t.battle.primary)) expect(t.chance(id)).toBeCloseTo(0.25)
  })

  it('gives teammates nothing', () => {
    const t = setup({ eidolon: 6 })
    expect(t.instance.teammateState(t.battle.member('ally'), 'enemy1')).toEqual({})
  })
})
