import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { lightConeWithoutBehaviour } from './equipment'
import { YetHopeIsPriceless } from './yetHopeIsPriceless'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const setup = () => {
  const a = memberOf('a', scriptedKit('a'))
  const b = memberOf('b', scriptedKit('b'))
  a.equipment = { lightCone: YetHopeIsPriceless, sets: [] }
  b.equipment = { lightCone: lightConeWithoutBehaviour({ id: 'y', name: 'y', reason: 'test' }), sets: [] }
  return battleOf([a, b], [idle('a'), idle('b')], recordingKernel().kernel)
}
const act = (battle: Battle, key: string, kind: 'basic' | 'skill' | 'ultimate' | 'followUp') => battle.performAction(key, 'x', kind, () => {})
const ticks = (battle: Battle, serial: number) => {
  for (const phase of ['turnStart', 'turnEnd'] as const) battle.timeline.modifiers.tick({ unit: 'a', serial, index: serial, at: 0, cycle: 1 }, phase)
}
const state = (battle: Battle) => instanceOf(battle, 'a', 0).attackerState!('enemy1').lightConeConditionals!

describe('Yet Hope Is Priceless', () => {
  it('has the DEF ignore from the start of battle for 2 of the wearer\'s turns, the Follow-Up bonus always', () => {
    const battle = setup()
    expect(state(battle)).toEqual({ fuaDmgBoost: true, ultFuaDefShred: true })
    ticks(battle, 1)
    expect(state(battle).ultFuaDefShred).toBe(true)
    ticks(battle, 2)
    expect(state(battle)).toEqual({ fuaDmgBoost: true, ultFuaDefShred: false })
  })

  it('gets it again after the wearer\'s Basic ATK only', () => {
    const battle = setup()
    ticks(battle, 1)
    ticks(battle, 2)
    for (const [key, kind] of [['b', 'basic'], ['a', 'skill'], ['a', 'ultimate'], ['a', 'followUp']] as const) act(battle, key, kind)
    expect(state(battle).ultFuaDefShred).toBe(false)
    act(battle, 'a', 'basic')
    expect(state(battle).ultFuaDefShred).toBe(true)
  })
})
