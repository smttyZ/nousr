import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { Battle, MAX_SKILL_POINTS } from './battle'

const profile = loadEnemyProfile('generic-moc')

/** Does nothing by itself; `raise` is how much it adds to the Skill Point limit when it is created. */
const idle = (raise = 0): Kit => ({
  characterId: 'idle',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => {
    if (raise > 0) battle.raiseMaxSkillPoints(self.key, raise)
    return { actions: {}, attackerState: () => ({}), teammateState: () => ({}) }
  },
})

function setup(start = 3, raises: number[] = [0]) {
  const battle = new Battle({
    members: raises.map((raise, i) => ({
      key: `m${i}`,
      kit: idle(raise),
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1000, def: 100, baseSpd: 100 },
      kernel: {
        unit: { characterId: 'idle', lightConeId: 'none', eidolon: 0, superimposition: 1 },
        build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
      },
    })),
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: start, techniques: false },
    kernel: { actionDamage: () => fakeResult({}) },
  })
  const seen: EngineEvents['skillPointsChanged'][] = []
  battle.timeline.bus.on('skillPointsChanged', (e) => seen.push(e))
  return { battle, seen }
}

describe('skillPointsChanged', () => {
  it('reports a recovery and a consumption with the count before and after', () => {
    const { battle, seen } = setup(3)
    battle.gainSkillPoints(1)
    battle.spendSkillPoints(2)
    expect(seen).toEqual([
      { amount: 1, before: 3, after: 4, overflow: 0 },
      { amount: -2, before: 4, after: 2, overflow: 0 },
    ])
  })

  it('splits a recovery at the limit into what counted and what was lost', () => {
    const { battle, seen } = setup(4)
    battle.gainSkillPoints(3)
    battle.gainSkillPoints(1)
    expect(seen).toEqual([
      { amount: 1, before: 4, after: 5, overflow: 2 },
      { amount: 0, before: 5, after: 5, overflow: 1 },
    ])
  })

  it('names the ally whose action it was, the inner one when actions nest, or the one given', () => {
    const { battle, seen } = setup(3, [0, 0])
    battle.performAction('m0', 'skill', 'skill', () => {
      battle.spendSkillPoints(1)
      battle.performAction('m1', 'follow_up', 'followUp', () => battle.gainSkillPoints(1))
      battle.gainSkillPoints(1, 'm1')
      battle.spendSkillPoints(1)
    })
    battle.gainSkillPoints(1)
    expect(seen.map((e) => e.by)).toEqual(['m0', 'm1', 'm1', 'm0', undefined])
  })

  it('says nothing for a change of 0', () => {
    const { battle, seen } = setup(3)
    battle.gainSkillPoints(0)
    battle.spendSkillPoints(0)
    expect(seen).toEqual([])
  })
})

describe('the Skill Point limit', () => {
  it('is 5, and raises from different characters add up', () => {
    expect(setup().battle.maxSkillPoints).toBe(MAX_SKILL_POINTS)
    const { battle } = setup(3, [2, 2]) // Archer and Rin Tohsaka: 5 + 2 + 2
    expect(battle.maxSkillPoints).toBe(9)
    battle.gainSkillPoints(20)
    expect(battle.skillPoints).toBe(9)
  })

  it('lets a battle start above 5 when a character raised it, and not otherwise', () => {
    expect(setup(7, [2]).battle.skillPoints).toBe(7)
    expect(setup(7, [0]).battle.skillPoints).toBe(5)
  })

  it('replaces a raise under the same key, and drops the points above a lowered limit without an event', () => {
    const { battle, seen } = setup(7, [2])
    battle.raiseMaxSkillPoints('m0', 1)
    expect([battle.maxSkillPoints, battle.skillPoints]).toEqual([6, 6])
    battle.raiseMaxSkillPoints('m0', 0)
    expect([battle.maxSkillPoints, battle.skillPoints]).toEqual([5, 5])
    expect(seen).toEqual([])
    expect(() => battle.raiseMaxSkillPoints('m0', -1)).toThrow(/must not be negative/)
  })
})
