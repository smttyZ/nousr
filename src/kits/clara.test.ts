import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { loadLevelTable, LevelView, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { Clara, claraModifierIds } from './clara'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ids = claraModifierIds('cl')

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, FUA: hit, ULT: hit, BREAK: [{ damage: 0, scaling: 0 }] })
    },
  }
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
}

function setup(options: { eidolon?: number, enemies?: number, techniques?: boolean, levels?: LevelView } = {}) {
  const e = options.eidolon ?? 0
  const requests: DamageRequest[] = []
  const member = (key: string, kit: Kit, characterId: string, eidolon: number): MemberSetup => ({
    key,
    kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
    ...(key === 'cl' && options.levels && { levels: options.levels }),
  })
  const battle = new Battle({
    members: [member('cl', Clara, '1107', e), member('a', Ally, 'ally', 0), member('b', Ally, 'ally', 0)],
    policy: [],
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const inst = battle.member('cl').instance
  const q = (name: string) => inst.quantities![name]!()
  const use = (action: string) => inst.actions[action]!.use()
  const total = () => dealt.reduce((sum, d) => sum + d.damage, 0)
  const energy = () => battle.party.get('cl').energy
  const hit = (unit = 'cl', hits = 1, attack = 'strike', enemy = 'enemy1') => battle.timeline.bus.emit('allyHit', { unit, enemy, attack, hits, damage: 0 })
  const attack = (enemy = 'enemy1', id = 'strike') => battle.timeline.bus.emit('enemyAttack', { enemy, attack: id })
  const ult = () => {
    battle.party.setEnergy('cl', 110)
    use('ultimate')
  }
  const turn = (phase: 'turnStart' | 'turnEnd', unit = 'cl', serial = 100) => battle.timeline.bus.emit(phase, { unit, serial, index: 1, at: 0, cycle: 1 })
  const state = () => battle.member('cl').instance.attackerState('enemy1')
  return { battle, requests, dealt, actions, q, use, total, energy, hit, attack, ult, turn, state }
}

describe('Basic ATK and Skill', () => {
  it('Basic: 100%, +20, +1 SP', () => {
    const t = setup()
    t.use('basic')
    expect(t.total()).toBe(1000)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
  })

  it('Skill: 120% to all, again on Marked enemies, then removes the Marks', () => {
    const t = setup({ enemies: 3 })
    t.hit('cl', 1, 'strike', 'enemy2')
    const before = t.total()
    t.use('skill')
    expect(t.total() - before).toBeCloseTo(3 * 1200 + 1200, 6)
    expect(t.energy()).toBe(5 + 30)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.q('marks')).toBe(0)
    expect(t.battle.enemies.toughness('enemy1')).toBe(480 - 30)
  })

  it('a partial Mark adds its share; marks from two attacks combine', () => {
    const t = setup()
    t.hit('cl', 0.5)
    t.attack()
    t.hit('cl', 0.5)
    expect(t.q('marks')).toBeCloseTo(0.75, 9)
    const before = t.total()
    t.use('skill')
    expect(t.total() - before).toBeCloseTo(1200 * 1.75, 6)
  })

  it('at E1 exactly, the Marks are kept', () => {
    const t = setup({ eidolon: 1 })
    t.hit()
    t.use('skill')
    expect(t.q('marks')).toBe(1)
  })

  it('E1 keeps the Marks; E3 raises Skill and Basic', () => {
    const t = setup({ eidolon: 3 })
    t.hit()
    t.use('skill')
    expect(t.q('marks')).toBe(1)
    const before = t.total()
    t.use('basic')
    expect(t.total() - before).toBeCloseTo(1100, 6)
    const e0 = setup({ eidolon: 0 })
    e0.hit()
    e0.use('skill')
    expect(e0.q('marks')).toBe(0)
  })
})

describe('talent Counter', () => {
  it('160% on the attacker only, +5 energy, Follow-Up, priced at the chance', () => {
    const t = setup({ enemies: 3 })
    t.hit('cl', 1, 'strike', 'enemy2')
    expect(t.total()).toBe(1600)
    expect(t.energy()).toBe(5)
    expect(t.actions.map((a) => [a.action, a.kind])).toEqual([['counter', 'followUp']])
    t.attack()
    t.hit('cl', 0.25)
    expect(t.total()).toBeCloseTo(1600 + 400, 6)
    expect(t.energy()).toBeCloseTo(6.25, 9)
    expect(t.actions[1]!.hitChance.enemy1).toBeCloseTo(0.25, 9)
    expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(480 - 7.5, 9)
  })

  it('a real attack gives her share (aggro 5 to 3 and 3); not for other allies below E6', () => {
    const t = setup()
    t.battle.enemies.takeTurn({ unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(t.total()).toBeCloseTo((5 / 11) * 1600, 6)
    expect(t.q('marks')).toBeCloseTo(5 / 11, 9)
  })

  it('takes 10% less damage', () => {
    expect(setup().battle.party.damageTakenMultiplier('cl')).toBeCloseTo(0.9, 9)
  })

  it('none once downed', () => {
    const t = setup()
    t.battle.party.takeDamage('cl', 2e9, 'enemy1')
    t.hit()
    t.hit('a')
    expect(t.total()).toBe(0)
  })
})

describe('Ultimate', () => {
  it('needs 110, +5, aggro x6, extra reduction, for 2 of her turns', () => {
    const t = setup()
    t.battle.party.setEnergy('cl', 109)
    expect(t.battle.member('cl').instance.actions.ultimate!.canUse()).toBe(false)
    t.ult()
    expect(t.energy()).toBe(5)
    expect(t.battle.party.aggro('cl')).toBe(30)
    expect(t.battle.party.damageTakenMultiplier('cl')).toBeCloseTo(0.9 * 0.75, 9)
    const tick = (serial: number) => t.battle.timeline.modifiers.tick({ unit: 'cl', serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
    tick(1)
    expect(t.battle.party.aggro('cl')).toBe(30)
    tick(2)
    expect(t.battle.party.aggro('cl')).toBe(5)
    expect(t.battle.party.damageTakenMultiplier('cl')).toBeCloseTo(0.9, 9)
    // The Enhanced Counters outlast the 2 turns.
    expect(t.q('enhanced_counters')).toBe(2)
  })

  it('counts the turn it is used in', () => {
    const t = setup()
    const tick = () => t.battle.timeline.modifiers.tick({ unit: 'cl', serial: 7, index: 1, at: 0, cycle: 1 }, 'turnEnd')
    // Applied during turn 7: the engine's `appliedInTurn` comes from the active turn.
    t.battle.timeline.modifiers.apply({ id: 'probe', target: 'cl', source: 'cl' })
    t.ult()
    expect(t.battle.timeline.modifiers.get('cl', ids.warrior)!.duration!.countApplicationTurn).toBe(true)
    tick()
    expect(t.battle.timeline.modifiers.get('cl', ids.warrior)!.turnsLeft).toBe(1)
  })

  it('Enhanced: any ally attacked, certain, 320% and 50% of it to the adjacent, 2 uses', () => {
    const t = setup({ enemies: 3 })
    t.ult()
    t.attack('enemy2')
    t.hit('a', 0.3, 'strike', 'enemy2')
    t.hit('b', 0.3, 'strike', 'enemy2')
    t.hit('cl', 0.4, 'strike', 'enemy2')
    expect(t.total()).toBeCloseTo(3200 + 2 * 1600, 6)
    expect(t.actions.filter((a) => a.action === 'enhanced_counter')).toHaveLength(1)
    expect(t.actions.filter((a) => a.action === 'counter')).toHaveLength(0)
    expect(t.q('enhanced_counters')).toBe(1)
    // Her share still Marks the attacker.
    expect(t.q('marks')).toBeCloseTo(0.4, 9)
    expect(t.energy()).toBe(5 + 5)
    t.attack()
    t.hit('a', 0.5)
    expect(t.q('enhanced_counters')).toBe(0)
    const before = t.total()
    t.attack()
    t.hit('a', 1)
    expect(t.total()).toBe(before)
    t.attack()
    t.hit('cl', 1)
    expect(t.total() - before).toBe(1600)
  })

  it('takes toughness from the adjacent when Enhanced', () => {
    const t = setup({ enemies: 3 })
    t.ult()
    t.attack('enemy2')
    t.hit('a', 1, 'strike', 'enemy2')
    expect(t.battle.enemies.toughness('enemy1')).toBe(450)
    expect(t.battle.enemies.toughness('enemy2')).toBe(450)
  })

  it('a new Ultimate resets the count', () => {
    const t = setup()
    t.ult()
    t.attack()
    t.hit('a')
    t.ult()
    expect(t.q('enhanced_counters')).toBe(2)
  })

  it('E2 ATK switch only while it lasts, and only at E2', () => {
    const t = setup({ eidolon: 2 })
    expect(t.state().characterConditionals!.e2UltAtkBuff).toBe(false)
    t.ult()
    expect(t.state().characterConditionals!.e2UltAtkBuff).toBe(true)
    const e1 = setup({ eidolon: 1 })
    e1.ult()
    expect(e1.state().characterConditionals!.e2UltAtkBuff).toBe(false)
  })

  it('E5: higher Ultimate and Talent', () => {
    const t = setup({ eidolon: 5 })
    t.ult()
    t.attack()
    t.hit('a')
    expect(t.total()).toBeCloseTo(1760 + 1728, 6)
    expect(t.battle.party.damageTakenMultiplier('cl')).toBeCloseTo(0.9 * 0.73, 9)
  })

  it('lower levels scale the multiples', () => {
    const table = loadLevelTable('1107', 0)!
    const levels = maxLevels(table, 0)
    const t = setup({ levels: new LevelView(table, { ...levels, abilities: { ...levels.abilities, ult: 1, talent: 1 } }, 0) })
    t.ult()
    t.attack()
    t.hit('a')
    expect(t.total()).toBeCloseTo(800 + 960, 6)
  })
})

describe('E4, E6, B3, Technique', () => {
  it('E4: -30% after a hit until her next turn starts, at the chance', () => {
    const t = setup({ eidolon: 4 })
    t.hit('cl', 0.5)
    expect(t.battle.party.damageTakenMultiplier('cl')).toBeCloseTo(0.9 * 0.85, 9)
    t.turn('turnStart', 'a')
    expect(t.battle.party.damageTakenMultiplier('cl')).toBeCloseTo(0.9 * 0.85, 9)
    t.turn('turnStart')
    expect(t.battle.party.damageTakenMultiplier('cl')).toBeCloseTo(0.9, 9)
  })

  it('E6: an ally attacked gives a 50% Counter and Mark, single-target shares adding up', () => {
    const t = setup({ eidolon: 6 })
    t.attack()
    t.hit('a', 0.3)
    t.hit('cl', 0.4)
    t.hit('b', 0.3)
    // 0.5 x 0.6 + 0.4 = 0.7 of a 176% Counter.
    expect(t.total()).toBeCloseTo(0.7 * 1760, 6)
    expect(t.q('marks')).toBeCloseTo(0.7, 9)
    expect(t.energy()).toBeCloseTo(3.5, 9)
  })

  it('E6 AoE: independent rolls', () => {
    const t = setup({ eidolon: 6 })
    t.attack('enemy1', 'sweep')
    t.hit('a', 1, 'sweep')
    t.hit('b', 1, 'sweep')
    expect(t.total()).toBeCloseTo(0.75 * 1760, 6)
    expect(t.q('marks')).toBeCloseTo(0.75, 9)
  })

  it('E6: three Enhanced Counters', () => {
    const t = setup({ eidolon: 6 })
    t.ult()
    expect(t.q('enhanced_counters')).toBe(3)
  })

  it('B3 locked takes Fribbels\' +30% back, on Counters only', () => {
    const table = loadLevelTable('1107', 0)!
    const levels = maxLevels(table, 0)
    const locked = setup({ levels: new LevelView(table, { ...levels, majorTraces: [true, true, false] }, 0) })
    expect(locked.state().injectedBuffs).toEqual([expect.objectContaining({ stat: 'DMG_PERCENT', value: -0.3, abilityKind: 'FUA' })])
    expect(setup().state().injectedBuffs).toEqual([])
  })

  it('Technique: toughness on the primary enemy and aggro for 2 turns', () => {
    const t = setup({ techniques: true, enemies: 3 })
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(420)
    expect(t.battle.enemies.ids.filter((id) => t.battle.enemies.toughness(id) < 480)).toHaveLength(1)
    expect(t.total()).toBe(0)
    expect(t.battle.party.aggro('cl')).toBe(30)
    const tick = (serial: number) => t.battle.timeline.modifiers.tick({ unit: 'cl', serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
    tick(1)
    expect(t.battle.party.aggro('cl')).toBe(30)
    tick(2)
    expect(t.battle.party.aggro('cl')).toBe(5)
    expect(setup().battle.enemies.toughness('enemy1')).toBe(480)
  })
})
