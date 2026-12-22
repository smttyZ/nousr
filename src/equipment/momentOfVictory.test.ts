import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { MomentOfVictory } from './momentOfVictory'
import { attackedChance } from './attackedChance'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const Plain: Kit = {
  characterId: 'p',
  path: 'Preservation',
  element: 'Ice',
  maxEnergy: 0,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
}

function setup(superimposition = 1) {
  const make = (key: string, wear: boolean): MemberSetup => ({
    key,
    kit: wear ? Plain : { ...Plain, path: 'Hunt' },
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 100_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'p', lightConeId: wear ? '23005' : 'x', eidolon: 0, superimposition: wear ? superimposition : 1 }, build: noBuild },
  })
  const battle = new Battle({
    members: [make('w', true), make('a', false)],
    policy: [],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }) },
  })
  const module = MomentOfVictory.create(battle, battle.member('w'))
  const state = () => module.attackerState!('enemy1')
  const def = () => state().injectedBuffs?.[0]?.value ?? 0
  const hit = (unit: string, hits: number, attack = 'strike') =>
    battle.timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack, hits, damage: 0 })
  const endTurn = (unit: string) => battle.timeline.bus.emit('turnEnd', { unit, serial: 1, index: 1, at: 0, cycle: 1 })
  return { battle, state, def, hit, endTurn }
}

describe('Moment of Victory', () => {
  it('raises the chance to be attacked by 200%', () => {
    const t = setup()
    // Preservation 6, times 3; the Hunt ally 3.
    expect(t.battle.party.aggro('w')).toBeCloseTo(18)
    expect(t.battle.party.aggro('a')).toBeCloseTo(3)
  })

  it('DEF when attacked, by the chance it was attacked, until the end of the wearer\'s turn; Fribbels\' switch off', () => {
    const t = setup()
    expect([t.def(), t.state().lightConeConditionals]).toEqual([0, { selfAttackedDefBuff: false }])
    t.hit('a', 1)
    expect(t.def()).toBe(0)
    t.hit('w', 0.5)
    expect(t.def()).toBeCloseTo(0.12)
    t.hit('w', 0.5)
    expect(t.def()).toBeCloseTo(0.24 * 0.75)
    t.endTurn('a')
    expect(t.def()).toBeCloseTo(0.18)
    t.endTurn('w')
    expect(t.def()).toBe(0)
    t.hit('w', 1)
    expect(t.state().injectedBuffs).toEqual([{ stat: 'DEF_PERCENT', value: 0.24, target: 'self', label: 'Moment of Victory' }])
  })

  it('S5: 40%', () => {
    const t = setup(5)
    t.hit('w', 1)
    expect(t.def()).toBeCloseTo(0.4)
  })

  it('attackedChance: hits for one-hit attacks, capped at 1; a bounce is 1 - (1 - p)^n', () => {
    const t = setup()
    expect(attackedChance(t.battle, { attack: 'strike', hits: 0.3 })).toBeCloseTo(0.3)
    expect(attackedChance(t.battle, { attack: 'sweep', hits: 1.4 })).toBe(1)
    const bouncy = { enemies: { profile: { pattern: [{ id: 'b', target: 'bounce', hits: 4 }] } } } as never
    expect(attackedChance(bouncy, { attack: 'b', hits: 2 })).toBeCloseTo(1 - 0.5 ** 4)
  })
})
