import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { DuranDynastyOfRunningWolves } from './duranDynastyOfRunningWolves'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const NAME = 'Duran, Dynasty of Running Wolves'
const setup = () =>
  battleOf(
    [memberOf('a', scriptedKit('a'), { module: DuranDynastyOfRunningWolves, pieces: 2 }), memberOf('b', scriptedKit('b'))],
    [idle('a'), idle('b')],
    recordingKernel().kernel,
  )
const act = (battle: Battle, key: string, kind: 'followUp' | 'basic' | 'ultimate' | 'trigger' = 'followUp') =>
  battle.performAction(key, 'f', kind, () => {})
const merit = (battle: Battle) => instanceOf(battle, 'a').attackerState!('enemy1').setConditionals![NAME]

describe('Duran, Dynasty of Running Wolves', () => {
  it('counts a Follow-Up of any party character, the wearer included, up to 5', () => {
    const battle = setup()
    expect(merit(battle)).toBe(0)
    act(battle, 'b')
    expect(merit(battle)).toBe(1)
    act(battle, 'a')
    expect(merit(battle)).toBe(2)
    for (let i = 0; i < 6; i++) act(battle, 'b')
    expect(merit(battle)).toBe(5)
  })

  it('does not count other actions', () => {
    const battle = setup()
    for (const kind of ['basic', 'ultimate', 'trigger'] as const) act(battle, 'b', kind)
    expect(merit(battle)).toBe(0)
  })

  it('counts a memosprite\'s Follow-Up (the game\'s script), and the one that grants a stack already has it', () => {
    const battle = setup()
    battle.addMemosprite({ id: 'b.sprite', owner: 'b', name: 'test', maxHp: 1000, baseAggro: 4, takeTurn: () => {} })
    act(battle, 'b.sprite')
    expect(merit(battle)).toBe(1)
    let during: unknown
    battle.performAction('a', 'f', 'followUp', () => (during = merit(battle)))
    expect(during).toBe(2)
  })

  it('has no duration', () => {
    const battle = setup()
    act(battle, 'b')
    for (let serial = 1; serial <= 10; serial++) {
      for (const phase of ['turnStart', 'turnEnd'] as const) battle.timeline.modifiers.tick({ unit: 'a', serial, index: serial, at: 0, cycle: 1 }, phase)
    }
    expect(merit(battle)).toBe(1)
  })
})
