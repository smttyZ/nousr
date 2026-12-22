import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import type { EngineEvents } from '../engine/events'
import { IVentureForthToHunt } from './iVentureForthToHunt'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import type { MemberEquipment } from './equipment'

/** `a` wears it, `b` wears nothing. */
function setup(characterId = 'a') {
  const a = memberOf('a', scriptedKit(characterId))
  a.equipment = { lightCone: IVentureForthToHunt, sets: [] } satisfies MemberEquipment
  return battleOf([a, memberOf('b', scriptedKit('b'))], [idle('a'), idle('b')], recordingKernel().kernel)
}

const act = (battle: Battle, key: string, kind: EngineEvents['actionUsed']['kind']) => battle.performAction(key, 'x', kind, () => {})
const stacks = (battle: Battle) => instanceOf(battle, 'a', 0).attackerState!('enemy1').lightConeConditionals!.luminfluxUltStacks
const turnEnd = (battle: Battle, unit: string) => battle.timeline.bus.emit('turnEnd', { unit, serial: 1, index: 1, at: 0, cycle: 1 })

describe('I Venture Forth to Hunt', () => {
  it('starts with no Luminflux and gains 1 per Follow-Up of the wearer, up to 2', () => {
    const battle = setup()
    expect(stacks(battle)).toBe(0)
    act(battle, 'a', 'basic')
    act(battle, 'a', 'ultimate')
    act(battle, 'b', 'followUp')
    expect(stacks(battle)).toBe(0)
    act(battle, 'a', 'followUp')
    expect(stacks(battle)).toBe(1)
    act(battle, 'a', 'followUp')
    act(battle, 'a', 'followUp')
    expect(stacks(battle)).toBe(2)
  })

  it('the Follow-Up that gives the stack already has it', () => {
    const battle = setup()
    let during: unknown
    battle.performAction('a', 'x', 'followUp', () => (during = stacks(battle)))
    expect(during).toBe(1)
  })

  it('loses 1 at the end of each turn of the wearer, not of others', () => {
    const battle = setup()
    act(battle, 'a', 'followUp')
    act(battle, 'a', 'followUp')
    turnEnd(battle, 'b')
    expect(stacks(battle)).toBe(2)
    turnEnd(battle, 'a')
    expect(stacks(battle)).toBe(1)
    turnEnd(battle, 'a')
    expect(stacks(battle)).toBe(0)
    turnEnd(battle, 'a')
    expect(stacks(battle)).toBe(0)
  })

  it('counts an Ultimate of Feixiao as a Follow-Up, and it has its own stack', () => {
    const battle = setup()
    battle.countAsFollowUp(({ actor, kind }) => actor === 'a' && kind === 'ultimate')
    let during: unknown
    battle.performAction('a', 'x', 'ultimate', () => (during = stacks(battle)))
    expect(during).toBe(1)
    act(battle, 'a', 'skill')
    expect(stacks(battle)).toBe(1)
  })
})
