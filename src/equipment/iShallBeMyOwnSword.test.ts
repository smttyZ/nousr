import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Path } from '../battle/party'
import type { Kit } from '../kits/kit'
import { IShallBeMyOwnSword } from './iShallBeMyOwnSword'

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
    members: [make('w'), make('a'), make('b')],
    policy: [],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }) },
  })
  const module = IShallBeMyOwnSword.create(battle, battle.member('w'))
  const state = () => module.attackerState!('enemy1')
  const stacks = () => state().lightConeConditionals!.eclipseStacks as number
  const pen = () => state().injectedBuffs?.[0]?.value ?? 0
  const hit = (unit: string, hits = 1, attack = 'strike') =>
    battle.timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack, hits, damage: 0 })
  const attack = (actor = 'w') =>
    battle.performAction(actor, 'basic', 'basic', () => battle.attack({ attacker: actor, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
  return { battle, state, stacks, pen, hit, attack }
}

describe('I Shall Be My Own Sword', () => {
  it('a teammate attacked or spending HP gives 1 stack each, up to 3, with Fribbels\' DEF switch off', () => {
    const t = setup()
    expect([t.stacks(), t.pen()]).toEqual([0, 0])
    t.hit('a')
    expect(t.stacks()).toBe(1)
    t.battle.party.consumeHp('b', 100, 'a')
    expect(t.stacks()).toBe(2)
    expect(t.pen()).toBe(0)
    t.hit('b')
    expect(t.stacks()).toBe(3)
    expect(t.pen()).toBeCloseTo(0.12)
    expect(t.state().lightConeConditionals!.maxStackDefPen).toBe(false)
    t.hit('b')
    expect(t.stacks()).toBe(3)
  })

  it('the wearer\'s own hits and HP spending give nothing', () => {
    const t = setup()
    t.hit('w')
    t.battle.party.consumeHp('w', 100, 'w')
    expect(t.stacks()).toBe(0)
  })

  it('damage HP loss gives no second stack: the attack is what counts', () => {
    const t = setup()
    t.battle.party.takeDamage('a', 100, 'enemy1')
    expect(t.stacks()).toBe(0)
  })

  it('by the chance of a single-target attack: the mean for the DMG, the chance of 3 for the DEF ignore; S5', () => {
    const t = setup(5)
    for (let i = 0; i < 3; i++) t.hit('a', 0.5)
    expect(t.stacks()).toBeCloseTo(1.5)
    expect(t.pen()).toBeCloseTo(0.125 * 0.2)
  })

  it('removed after the wearer\'s attack only; kept through a teammate\'s attack, a turn end and an action with no attack', () => {
    const t = setup()
    t.hit('a')
    t.attack('a')
    t.battle.timeline.bus.emit('turnEnd', { unit: 'w', serial: 1, index: 1, at: 0, cycle: 1 })
    t.battle.performAction('w', 'skill', 'skill', () => {})
    expect(t.stacks()).toBe(1)
    t.attack('w')
    expect(t.stacks()).toBe(0)
  })

  it('does nothing for another Path', () => {
    const t = setup(1, 'Hunt')
    t.hit('a')
    expect(t.state()).toEqual({ lightConeConditionals: { eclipseStacks: 0, maxStackDefPen: false } })
  })
})
