import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { HunterOfGlacialForest } from './hunterOfGlacialForest'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const setup = (pieces: 2 | 4 = 4) =>
  battleOf(
    [memberOf('a', scriptedKit('a'), { module: HunterOfGlacialForest, pieces }), memberOf('b', scriptedKit('b'))],
    [idle('a'), idle('b')],
    recordingKernel().kernel,
  )
const act = (battle: Battle, key: string, kind: 'basic' | 'skill' | 'ultimate' | 'followUp') => battle.performAction(key, 'x', kind, () => {})
const ticks = (battle: Battle, serial: number) => {
  for (const phase of ['turnStart', 'turnEnd'] as const) battle.timeline.modifiers.tick({ unit: 'a', serial, index: serial, at: 0, cycle: 1 }, phase)
}
const on = (battle: Battle) => instanceOf(battle, 'a').attackerState!('enemy1').setConditionals!['Hunter of Glacial Forest']

describe('Hunter of Glacial Forest', () => {
  it('is off until the wearer\'s ultimate, and no one else\'s or another action', () => {
    const battle = setup()
    expect(on(battle)).toBe(false)
    act(battle, 'b', 'ultimate')
    for (const other of ['basic', 'skill', 'ultimate', 'followUp'] as const) if (other !== 'ultimate') act(battle, 'a', other)
    expect(on(battle)).toBe(false)
    act(battle, 'a', 'ultimate')
    expect(on(battle)).toBe(true)
  })

  it('already holds for the Ultimate that gives it', () => {
    const battle = setup()
    let during: unknown
    battle.performAction('a', 'x', 'ultimate', () => (during = on(battle)))
    expect(during).toBe(true)
  })

  it('lasts 2 of the wearer\'s turns', () => {
    const battle = setup()
    act(battle, 'a', 'ultimate')
    for (let serial = 1; serial <= 2; serial++) {
      expect(on(battle)).toBe(true)
      ticks(battle, serial)
    }
    expect(on(battle)).toBe(false)
  })

  it('has no effect of its own with 2 pieces', () => {
    const battle = setup(2)
    act(battle, 'a', 'ultimate')
    expect(instanceOf(battle, 'a').attackerState).toBeUndefined()
  })
})
