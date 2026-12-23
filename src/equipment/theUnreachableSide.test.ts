import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { TheUnreachableSide } from './theUnreachableSide'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const plain = (path: Path): Kit => ({
  characterId: 'p',
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
})

function setup(superimposition = 1, path: Path = 'Destruction') {
  const make = (key: string): MemberSetup => ({
    key,
    kit: plain(key === 'w' ? path : 'Hunt'),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 100_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'p', lightConeId: 'x', eidolon: 0, superimposition: key === 'w' ? superimposition : 1 }, build: noBuild },
  })
  const battle = new Battle({
    members: [make('w'), make('a')],
    policy: [],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }) },
  })
  const module = TheUnreachableSide.create(battle, battle.member('w'))
  const state = () => module.attackerState!('enemy1')
  const dmg = () => state().injectedBuffs?.[0]?.value ?? 0
  const hit = (unit: string, hits = 1) =>
    battle.timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack: 'strike', hits, damage: 0 })
  const attack = (actor = 'w') =>
    battle.performAction(actor, 'basic', 'basic', () => battle.attack({ attacker: actor, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
  return { battle, state, dmg, hit, attack }
}

describe('The Unreachable Side', () => {
  it('DMG up when the wearer is attacked, at the expected value, Fribbels\' switch off', () => {
    const t = setup()
    expect(t.state()).toEqual({ lightConeConditionals: { dmgBuff: false } })
    t.hit('a')
    expect(t.dmg()).toBe(0)
    t.hit('w', 0.5)
    expect(t.dmg()).toBeCloseTo(0.12)
    t.hit('w', 0.5)
    expect(t.dmg()).toBeCloseTo(0.18)
    expect(t.state().lightConeConditionals).toEqual({ dmgBuff: false })
  })

  it('HP the wearer spends, or an ally makes it spend, gives the whole buff (S5 40%); damage taken alone does not', () => {
    const t = setup(5)
    t.battle.party.takeDamage('w', 100, 'enemy1')
    expect(t.dmg()).toBe(0)
    t.battle.party.consumeHp('a', 100, 'w')
    expect(t.dmg()).toBe(0)
    t.battle.party.consumeHp('w', 100, 'a')
    expect(t.dmg()).toBeCloseTo(0.4)
  })

  it('removed after the wearer\'s attack only', () => {
    const t = setup()
    t.hit('w')
    t.attack('a')
    t.battle.timeline.bus.emit('turnEnd', { unit: 'w', serial: 1, index: 1, at: 0, cycle: 1 })
    t.battle.performAction('w', 'skill', 'skill', () => {})
    expect(t.dmg()).toBeCloseTo(0.24)
    t.attack('w')
    expect(t.dmg()).toBe(0)
  })

  it('does nothing for another Path', () => {
    const t = setup(1, 'Hunt')
    t.hit('w')
    expect(t.state()).toEqual({ lightConeConditionals: { dmgBuff: false } })
  })
})
