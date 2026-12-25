import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Argenti, argentiScalings, E2_ATK } from './argenti'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** 1,000 damage per 100% on every ability. */
const kernel: DamageKernel = {
  actionDamage: () => {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: [{ damage: 100 }] }, ZERO_STATS)
  },
}

interface Options {
  eidolon?: number
  enemies?: number
  levels?: LevelView
  techniques?: boolean
  energyRegen?: number
}

function setup(o: Options = {}) {
  const { eidolon = 0, enemies = 1, levels, techniques = false, energyRegen } = o
  const member: MemberSetup = {
    key: 'ar',
    kit: Argenti,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 100, ...(energyRegen !== undefined && { energyRegen }) },
    kernel: { unit: { characterId: '1302', lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
    ...(levels && { levels }),
  }
  const battle = new Battle({
    members: [member],
    policy: [],
    profile: { ...profile, toughness: 100_000 },
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques },
    kernel,
  })
  const attacks: EngineEvents['attackResolved'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const instance = battle.member('ar').instance
  const use = (name: string) => instance.actions[name]!.use()
  const q = (name: string) => instance.quantities![name]!()
  const energy = () => battle.party.get('ar').energy
  const setEnergy = (n: number) => battle.party.setEnergy('ar', n)
  const state = (enemy = 'enemy1') => instance.attackerState(enemy)
  const conditionals = (enemy = 'enemy1') => state(enemy).characterConditionals!
  let serial = 100
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  /** What the kit's `onBattleStart` does, without running the battle. */
  const start = () => instance.onBattleStart!({ techniques })
  return { battle, attacks, dealt, instance, use, q, energy, setEnergy, state, conditionals, turn, start }
}

/** The stacks and e2 switch the kernel is asked with at the time of each attack. */
function seen(t: ReturnType<typeof setup>) {
  const list: Array<Record<string, unknown>> = []
  t.battle.timeline.bus.on('damageDealt', () => list.push({ ...t.conditionals() }))
  return list
}

describe('Argenti: values from the in-game text', () => {
  it('multiples by eidolon', () => {
    expect(argentiScalings(0)).toEqual({ basic: 1, skill: 1.2, ult: 1.6, enhanced: 2.8, extraHit: 0.95 })
    expect(argentiScalings(3)).toEqual({ basic: 1, skill: 1.32, ult: 1.6, enhanced: 2.8, extraHit: 0.95 })
    expect(argentiScalings(5)).toEqual({ basic: 1.1, skill: 1.32, ult: 1.728, enhanced: 3.024, extraHit: 1.026 })
  })
})

describe('Argenti: Basic, Skill and the Talent', () => {
  it('Basic: 1 SP, 20 + 3 energy, 1 stack, before the damage', () => {
    const t = setup({ enemies: 3 })
    const s = seen(t)
    t.use('basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBeCloseTo(23)
    expect(t.q('apotheosis')).toBe(1)
    expect(s[0]!.talentStacks).toBe(1)
    expect(t.dealt).toHaveLength(1)
    expect(t.dealt[0]!.damage).toBeCloseTo(1000)
    expect(t.attacks[0]!.parts).toEqual([{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }])
  })

  it('Skill: all enemies, 30 + 3 per enemy, a stack per enemy', () => {
    const t = setup({ enemies: 3 })
    const s = seen(t)
    t.use('skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBeCloseTo(39)
    expect(s.map((x) => x.talentStacks)).toEqual([3, 3, 3])
    expect(t.dealt.map((d) => d.damage)).toEqual([1200, 1200, 1200])
    expect(t.attacks[0]!.parts).toEqual([{ shape: 'aoe', scaling: 1.2, hit: 0, toughness: 30 }])
  })

  it("the Talent's energy is raised by Energy Regeneration Rate", () => {
    const t = setup({ enemies: 5, energyRegen: 0.2 })
    t.use('skill')
    expect(t.energy()).toBeCloseTo((30 + 15) * 1.2)
  })

  it('stacks cap at 10, at 12 with E4', () => {
    for (const [eidolon, cap] of [[0, 10], [4, 12]] as const) {
      const t = setup({ enemies: 5, eidolon })
      t.use('skill')
      t.use('skill')
      t.use('skill')
      expect(t.q('apotheosis')).toBe(cap)
    }
  })

  it('B1: a stack at the start of his own turn only, and not with the trace locked', () => {
    const t = setup()
    t.battle.timeline.bus.emit('turnStart', { unit: 'ar', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(t.q('apotheosis')).toBe(1)
    t.battle.timeline.bus.emit('turnEnd', { unit: 'ar', serial: 1, index: 1, at: 0, cycle: 1 })
    t.turn('enemy1')
    expect(t.q('apotheosis')).toBe(1)
    const locked = setup({ levels: new LevelView(loadLevelTable('1302', 0)!, { ...maxLevels(loadLevelTable('1302', 0)!, 0), majorTraces: [false, true, true] }, 0) })
    locked.turn('ar')
    expect(locked.q('apotheosis')).toBe(0)
  })
})

describe('Argenti: Ultimates', () => {
  it('90 energy: consumed (not emptied), +5, +3 per enemy, stacks before damage', () => {
    const t = setup({ enemies: 3 })
    const s = seen(t)
    t.setEnergy(100)
    t.use('ultimate')
    expect(t.energy()).toBeCloseTo(10 + 5 + 9)
    expect(s[0]!.talentStacks).toBe(3)
    expect(s[0]!.ultEnhanced).toBe(false)
    expect(t.attacks[0]!.parts).toEqual([{ shape: 'aoe', scaling: 1.6, hit: 0, toughness: 60 }])
    expect(t.dealt.map((d) => d.damage)).toEqual([1600, 1600, 1600])
  })

  it('180 energy: the button is the enhanced Ultimate, with 6 extra hits', () => {
    const t = setup({ enemies: 3 })
    const s = seen(t)
    t.setEnergy(180)
    expect(t.q('enhanced_ult')).toBe(true)
    t.use('ultimate')
    expect(t.energy()).toBeCloseTo(5 + 9)
    expect(s[0]!.ultEnhanced).toBe(true)
    expect(t.conditionals().ultEnhanced).toBe(false)
    expect(t.attacks[0]!.parts).toEqual([
      { shape: 'aoe', scaling: 2.8, hit: 0, toughness: 60 },
      { shape: 'bounce', scaling: 0.95, hits: 6, hit: 0, toughness: 15 },
    ])
    // 2.8 each plus 6 x 0.95 split over 3 enemies.
    expect(t.dealt.map((d) => d.damage)).toEqual([4700, 4700, 4700].map((x) => expect.closeTo(x, 6)))
  })

  it('not available below 90; at 179 it is still the small one', () => {
    const t = setup()
    t.setEnergy(89)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.setEnergy(90)
    expect(t.instance.actions.ultimate!.canUse()).toBe(true)
    t.setEnergy(179)
    expect(t.q('enhanced_ult')).toBe(false)
    t.use('ultimate')
    expect(t.attacks[0]!.parts).toHaveLength(1)
  })

  it('E5 multiples', () => {
    const t = setup({ eidolon: 5 })
    t.setEnergy(180)
    t.use('ultimate')
    expect(t.attacks[0]!.parts[0]).toMatchObject({ scaling: 3.024 })
    expect(t.attacks[0]!.parts[1]).toMatchObject({ scaling: 1.026 })
  })
})

describe('Argenti: eidolons and traces', () => {
  it('E2: with 3+ enemies the Ultimate itself has the ATK, for one turn counted at turn end', () => {
    const t = setup({ eidolon: 2, enemies: 3 })
    const s = seen(t)
    t.setEnergy(90)
    t.use('ultimate')
    expect(s[0]!.e2UltAtkBuff).toBe(true)
    expect(t.battle.timeline.modifiers.has('ar', `${E2_ATK}:ar`)).toBe(true)
    t.battle.timeline.bus.emit('turnStart', { unit: 'ar', serial: 101, index: 1, at: 0, cycle: 1 })
    t.battle.timeline.modifiers.tick({ unit: 'ar', serial: 101, index: 1, at: 0, cycle: 1 }, 'turnStart')
    expect(t.conditionals().e2UltAtkBuff).toBe(true)
    t.battle.timeline.modifiers.tick({ unit: 'ar', serial: 101, index: 1, at: 0, cycle: 1 }, 'turnEnd')
    expect(t.conditionals().e2UltAtkBuff).toBe(false)
  })

  it('E2: not with 2 enemies, nor below E2', () => {
    for (const [eidolon, enemies] of [[2, 2], [1, 3]] as const) {
      const t = setup({ eidolon, enemies })
      t.setEnergy(90)
      t.use('ultimate')
      expect(t.conditionals().e2UltAtkBuff).toBe(false)
    }
  })

  it('B3: on at 50% HP or less, per enemy', () => {
    const t = setup({ enemies: 2 })
    const max = t.battle.enemyHp('enemy1').max
    t.battle.enemies.takeDamage('enemy1', max * 0.5)
    t.battle.enemies.takeDamage('enemy2', max * 0.49)
    expect(t.conditionals('enemy1').enemyHp50).toBe(true)
    expect(t.conditionals('enemy2').enemyHp50).toBe(false)
  })

  it('B2: 2 energy per enemy at battle start; E4: 2 stacks; Technique: 15 energy', () => {
    const t = setup({ eidolon: 4, enemies: 5, techniques: true })
    t.start()
    expect(t.energy()).toBeCloseTo(25)
    expect(t.q('apotheosis')).toBe(2)
    const e3 = setup({ eidolon: 3, enemies: 5 })
    e3.start()
    expect(e3.energy()).toBeCloseTo(10)
    expect(e3.q('apotheosis')).toBe(0)
  })

  it('lower levels: multiples and the Talent CRIT Rate follow the tables', () => {
    const table = loadLevelTable('1302', 0)!
    const levels = new LevelView(table, { ...maxLevels(table, 0), abilities: { ...maxLevels(table, 0).abilities, skill: 1, talent: 1, ult: 1 } }, 0)
    const t = setup({ enemies: 2, levels })
    t.use('skill')
    expect(t.attacks[0]!.parts[0]).toMatchObject({ scaling: expect.closeTo(0.6, 6) })
    // 2 stacks x (1% - 2.5%).
    expect(t.state().injectedBuffs).toEqual([expect.objectContaining({ stat: 'CRIT_RATE', value: expect.closeTo(-0.03, 6) })])
    t.setEnergy(180)
    t.use('ultimate')
    expect(t.attacks[1]!.parts[0]).toMatchObject({ scaling: expect.closeTo(1.68, 6) })
    expect(t.attacks[1]!.parts[1]).toMatchObject({ scaling: expect.closeTo(0.57, 6) })
  })
})
