import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import type { EngineEvents } from '../engine/events'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import type { MemberEquipment } from './equipment'
import { WorrisomeBlissful } from './worrisomeBlissful'

function setup(characterId = 'a') {
  const a = memberOf('a', scriptedKit(characterId))
  a.equipment = { lightCone: WorrisomeBlissful, sets: [] } satisfies MemberEquipment
  return battleOf([a, memberOf('b', scriptedKit('b'))], [idle('a'), idle('b')], recordingKernel().kernel, { enemyCount: 3 })
}

const enemies = (battle: Battle) => battle.enemies.ids as [string, string, string]
const attack = (battle: Battle, key: string, kind: EngineEvents['actionUsed']['kind'], part: { shape: 'single' | 'aoe' } | { shape: 'bounce', hits: number }, hits = 1) =>
  battle.performAction(key, 'x', kind, () => {
    for (let i = 0; i < hits; i++) battle.attack({ attacker: key, ability: 'FUA', parts: [{ scaling: 1, hit: 0, ...part }] })
  })
const tame = (battle: Battle, enemy: string) => instanceOf(battle, 'a', 0).attackerState!(enemy).lightConeConditionals!.targetTameStacks

describe('Worrisome, Blissful', () => {
  it("adds 1 Tame to each enemy the wearer's Follow-Up hits, up to 2, and nothing else does", () => {
    const battle = setup()
    const [left, mid, right] = enemies(battle)
    attack(battle, 'a', 'basic', { shape: 'aoe' })
    attack(battle, 'b', 'followUp', { shape: 'aoe' })
    expect([tame(battle, left), tame(battle, mid), tame(battle, right)]).toEqual([0, 0, 0])
    attack(battle, 'a', 'followUp', { shape: 'single' })
    expect([tame(battle, left), tame(battle, mid), tame(battle, right)]).toEqual([0, 1, 0])
    attack(battle, 'a', 'followUp', { shape: 'aoe' })
    attack(battle, 'a', 'followUp', { shape: 'aoe' })
    expect([tame(battle, left), tame(battle, mid), tame(battle, right)]).toEqual([2, 2, 2])
  })

  it('once per action and enemy, after the attack: the Follow-Up that adds a stack does not have it', () => {
    const battle = setup()
    const [, mid] = enemies(battle)
    const seen: unknown[] = []
    battle.timeline.bus.on('damageDealt', () => seen.push(tame(battle, mid)))
    attack(battle, 'a', 'followUp', { shape: 'single' }, 2)
    expect(seen).toEqual([0, 1])
    expect(tame(battle, mid)).toBe(1)
  })

  it('is a debuff, on the enemy', () => {
    const battle = setup()
    const [, mid] = enemies(battle)
    attack(battle, 'a', 'followUp', { shape: 'single' })
    expect(battle.timeline.modifiers.get(mid, 'lightcone.23016.tame:a')).toMatchObject({ debuff: true, source: 'a' })
  })

  it('a random-target Follow-Up adds its chance of hitting', () => {
    const battle = setup()
    const [left] = enemies(battle)
    attack(battle, 'a', 'followUp', { shape: 'bounce', hits: 1 })
    expect(tame(battle, left)).toBeCloseTo(1 / 3, 9)
  })

  it('gives teammates the same stacks of the enemy they hit', () => {
    const battle = setup()
    const [left, mid] = enemies(battle)
    attack(battle, 'a', 'followUp', { shape: 'single' })
    const given = (enemy: string) => instanceOf(battle, 'a', 0).teammateState!(battle.member('b'), enemy).lightConeConditionals
    expect([given(mid), given(left)]).toEqual([{ targetTameStacks: 1 }, { targetTameStacks: 0 }])
  })

  it("counts Topaz's Basic ATK as a Follow-Up", () => {
    const battle = setup()
    battle.countAsFollowUp(({ actor, kind }) => actor === 'a' && kind === 'basic')
    const [, mid] = enemies(battle)
    attack(battle, 'a', 'basic', { shape: 'single' })
    expect(tame(battle, mid)).toBe(1)
  })
})
