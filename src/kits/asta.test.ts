import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import { battleOf, noBuild, noCone } from '../equipment/setTestKit'
import type { EngineEvents } from '../engine'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable } from '../levels/levels'
import { Asta, BURN, ULT_SPD } from './asta'
import type { Kit } from './kit'
import type { Element } from '../scenario/types'

const ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Ice',
  maxEnergy: 100,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, kit: Kit, characterId: string, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: noCone, sets: [] },
  ...(levels && { levels }),
})

interface Options {
  eidolon?: number
  levels?: LevelView
  enemyCount?: number
  weaknesses?: 'all' | Element[]
}

function setup(o: Options = {}) {
  const hit = [{ damage: 1000, scaling: 1 }]
  const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: hit, SKILL: hit, DOT: hit, BREAK: hit }) }
  const members = [member('asta', Asta, '1009', o.eidolon ?? 0, o.levels), member('a', ally, 'a', 0)]
  const battle: Battle = battleOf(members, [], kernel, {
    enemyCount: o.enemyCount ?? 1,
    weaknesses: o.weaknesses ?? ['Ice'],
    start: { energy: 0, skillPoints: 3, techniques: false },
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const kit = battle.member('asta').instance
  const act = (what = 'basic') => kit.actions[what]!.use()
  const ult = () => {
    battle.party.setEnergy('asta', 120)
    act('ultimate')
  }
  const info = (unit: string, serial: number, index: number) => ({ unit, serial, index, at: 0, cycle: 1 })
  /** Her `index`th turn starts. */
  const turnStart = (index: number) => battle.timeline.bus.emit('turnStart', info('asta', index, index))
  const tick = (unit: string, serial: number, phase: 'turnStart' | 'turnEnd') => battle.timeline.modifiers.tick(info(unit, serial, serial), phase)
  const stacks = () => kit.quantities!.charging!() as number
  const state = (who = 'a') => kit.teammateState(battle.member(who), battle.primary)
  const cond = (who = 'a') => state(who).characterConditionals!
  const energy = () => battle.party.get('asta').energy
  return { battle, kit, dealt, act, ult, turnStart, tick, stacks, state, cond, energy }
}

const value = (list: InjectedBuff[] | undefined, stat: string) => (list ?? []).filter((x) => x.stat === stat).reduce((s, x) => s + x.value, 0)

describe('actions', () => {
  it('Basic ATK: 100% (110% at E5), 30 toughness, +20 energy, +1 Skill Point', () => {
    for (const [eidolon, scaling] of [[0, 1], [4, 1], [5, 1.1]] as const) {
      const t = setup({ eidolon, weaknesses: 'all' })
      t.act()
      expect(t.dealt.filter((d) => d.ability === 'BASIC').map((d) => d.scaling)).toEqual([scaling])
      expect(t.energy()).toBeCloseTo(20)
      expect(t.battle.skillPoints).toBe(4)
      expect(t.battle.enemies.maxToughness(t.battle.primary) - t.battle.enemies.toughness(t.battle.primary)).toBe(30)
    }
  })

  it('Skill: 5 hits of 50% (55% at E3; a 6th at E1), 30 energy (36), toughness 30 + 15 per extra hit, -1 Skill Point', () => {
    for (const [eidolon, total, energy, toughness] of [[0, 2.5, 30, 90], [1, 3, 36, 105], [3, 3.3, 36, 105]] as const) {
      const t = setup({ eidolon, weaknesses: 'all' })
      t.act('skill')
      expect(t.battle.skillPoints).toBe(2)
      expect(t.energy()).toBeCloseTo(energy)
      expect(t.dealt[0]!.scaling).toBeCloseTo(total)
      expect(t.battle.enemies.maxToughness(t.battle.primary) - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(toughness)
    }
  })

  it('the Burn of B1: 3 turns, 50% (55% at E5) ATK DoT, at the enemy\'s turn start', () => {
    for (const [eidolon, scaling] of [[0, 0.5], [5, 0.55]] as const) {
      const t = setup({ eidolon })
      t.act()
      const enemy = t.battle.primary
      expect(t.battle.timeline.modifiers.get(enemy, `${BURN}:asta`)!.turnsLeft).toBe(3)
      expect(t.battle.dots.chance(enemy, 'burn')).toBe(1)
      t.battle.dots.tick(enemy)
      expect(t.dealt.filter((d) => d.ability === 'DOT').map((d) => d.scaling)).toEqual([scaling])
    }
  })
})

describe('Charging', () => {
  it('1 stack per enemy hit, 2 if Fire-weak, at most 5, after the attack', () => {
    const plain = setup()
    plain.act()
    expect(plain.stacks()).toBe(1)
    const weak = setup({ weaknesses: ['Fire'] })
    weak.act()
    expect(weak.stacks()).toBe(2)
    for (let i = 0; i < 3; i++) weak.act()
    expect(weak.stacks()).toBe(5)
  })

  it('a random hit counts an enemy with its chance of being hit', () => {
    const t = setup({ enemyCount: 3 })
    t.act('skill')
    // The designated enemy for sure, each other one 1 - (2/3)^4.
    expect(t.stacks()).toBeCloseTo(1 + 2 * (1 - (2 / 3) ** 4))
  })

  it('the Ultimate is no attack', () => {
    const t = setup()
    t.ult()
    expect(t.stacks()).toBe(0)
  })

  it('loses 3 (2 at E6) at the start of her turns from the second one, never below 0', () => {
    for (const [eidolon, left] of [[0, 2], [6, 3]] as const) {
      const t = setup({ eidolon, weaknesses: ['Fire'] })
      for (let i = 0; i < 3; i++) t.act()
      t.turnStart(1)
      expect(t.stacks()).toBe(5)
      t.turnStart(2)
      expect(t.stacks()).toBe(left)
      t.turnStart(3)
      t.turnStart(4)
      expect(t.stacks()).toBe(0)
    }
  })

  it('E2: no loss at the next turn after an Ultimate, only that one', () => {
    for (const [eidolon, after] of [[0, 2], [2, 5]] as const) {
      const t = setup({ eidolon, weaknesses: ['Fire'] })
      t.turnStart(1)
      for (let i = 0; i < 3; i++) t.act()
      t.ult()
      t.turnStart(2)
      expect(t.stacks()).toBe(after)
      t.turnStart(3)
      expect(t.stacks()).toBe(Math.max(0, after - 3))
    }
  })

  it('E4: Energy Regeneration Rate +15% from 2 stacks, gone below', () => {
    const t = setup({ eidolon: 4 })
    const regen = () => t.battle.party.get('asta').energyRegen
    t.act()
    expect(regen()).toBeCloseTo(0)
    t.act()
    expect(regen()).toBeCloseTo(0.15)
    t.act()
    expect(regen()).toBeCloseTo(0.15)
    t.turnStart(1)
    t.turnStart(2)
    expect(regen()).toBeCloseTo(0)
    const low = setup({ eidolon: 3, weaknesses: ['Fire'] })
    low.act()
    expect(low.battle.party.get('asta').energyRegen).toBe(0)
  })

  it('gives the team ATK per stack (the slider) and Fire DMG; B3 DEF is Fribbels\' own', () => {
    const t = setup({ weaknesses: ['Fire'] })
    expect(t.cond().talentBuffStacks).toBe(0)
    t.act()
    expect(t.cond().talentBuffStacks).toBe(2)
    expect(t.cond('asta').talentBuffStacks).toBe(2)
    expect(t.cond().fireDmgBoost).toBe(true)
    expect(value(t.kit.attackerState(t.battle.primary).injectedBuffs, 'DEF_PERCENT')).toBe(0)
  })
})

describe('Ultimate', () => {
  it('costs 120, gives 5 energy and 50 SPD (52.8 at E5) to every ally for 2 of their turn ends', () => {
    for (const [eidolon, spd] of [[0, 50], [5, 52.8]] as const) {
      const t = setup({ eidolon })
      expect(t.kit.actions.ultimate!.canUse()).toBe(false)
      t.ult()
      expect(t.energy()).toBeCloseTo(5)
      for (const unit of ['asta', 'a']) expect(t.battle.timeline.modifiers.get(unit, ULT_SPD)!.spdFlat).toBeCloseTo(spd)
      expect(t.cond().ultSpdBuff).toBe(true)
      t.tick('a', 1, 'turnStart')
      t.tick('a', 2, 'turnEnd')
      expect(t.cond().ultSpdBuff).toBe(true)
      t.tick('a', 3, 'turnEnd')
      expect(t.cond().ultSpdBuff).toBe(false)
      expect(t.cond('asta').ultSpdBuff).toBe(true)
    }
  })
})

describe('knocked down', () => {
  it('her stacks and Fire DMG go', () => {
    const t = setup({ weaknesses: ['Fire'] })
    t.act()
    t.battle.party.takeDamage('asta', 1e12, t.battle.primary)
    expect(t.cond().talentBuffStacks).toBe(0)
    expect(t.cond().fireDmgBoost).toBe(false)
  })

  it('the E4 Energy Regeneration Rate goes with the stacks', () => {
    const t = setup({ eidolon: 4, weaknesses: ['Fire'] })
    t.act()
    t.battle.party.takeDamage('asta', 1e12, t.battle.primary)
    expect(t.battle.party.get('asta').energyRegen).toBeCloseTo(0)
  })
})

describe('traces and levels', () => {
  const view = (level: number, traces: boolean) => {
    const table = loadLevelTable('1009', 0)!
    return new LevelView(table, {
      abilities: { basic: level, skill: level, ult: level, talent: level },
      majorTraces: [traces, traces, traces],
      minorTraces: table.minor_traces.map(() => true),
      source: 'scenario',
      abilityVersion: 0,
    }, 0)
  }

  it('locked traces: no Burn, no Fire DMG, B3\'s DEF taken back', () => {
    const t = setup({ levels: view(6, false), weaknesses: ['Fire'] })
    t.act()
    expect(t.battle.dots.on(t.battle.primary)).toEqual([])
    expect(t.cond().fireDmgBoost).toBe(false)
    expect(value(t.kit.attackerState(t.battle.primary).injectedBuffs, 'DEF_PERCENT')).toBeCloseTo(-0.12)
  })

  it('level 1: 50% Basic, 25% Skill hit, SPD 36, ATK 7% per stack', () => {
    const t = setup({ levels: view(1, true), weaknesses: ['Fire'] })
    t.act()
    expect(t.dealt[0]!.scaling).toBeCloseTo(0.5)
    expect(value(t.state().injectedBuffs, 'ATK_PERCENT')).toBeCloseTo(-0.14)
    t.act('skill')
    expect(t.dealt.at(-1)!.scaling).toBeCloseTo(0.25 * 5)
    t.ult()
    expect(t.battle.timeline.modifiers.get('a', ULT_SPD)!.spdFlat).toBeCloseTo(36)
    expect(value(t.state().injectedBuffs, 'SPD')).toBeCloseTo(-14)
  })
})