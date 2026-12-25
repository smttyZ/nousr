import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { CityOfConvergingStars } from './cityOfConvergingStars'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const setup = () =>
  battleOf(
    [memberOf('a', scriptedKit('a'), { module: CityOfConvergingStars, pieces: 2 }), memberOf('b', scriptedKit('b'))],
    [idle('a'), idle('b')],
    recordingKernel().kernel,
  )
const act = (battle: Battle, key: string, kind: 'followUp' | 'basic' = 'followUp') => battle.performAction(key, 'f', kind, () => {})
const value = (battle: Battle) => instanceOf(battle, 'a').attackerState!('enemy1').setConditionals!['City of Converging Stars']
const tick = (battle: Battle, unit: string, serial: number, phase: 'turnStart' | 'turnEnd') =>
  battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, phase)

describe('City of Converging Stars', () => {
  it('is off until the wearer\'s own Follow-Up, then ATK only (never the CRIT DMG part)', () => {
    const battle = setup()
    expect(value(battle)).toBe(0)
    act(battle, 'b')
    act(battle, 'a', 'basic')
    expect(value(battle)).toBe(0)
    let during: unknown
    battle.performAction('a', 'f', 'followUp', () => (during = value(battle)))
    expect(during).toBe(1)
    expect(value(battle)).toBe(1)
    expect(instanceOf(battle, 'a').teammateState).toBeUndefined()
  })

  it('lasts 2 of the wearer\'s turns, counted at turn end, and a new Follow-Up refreshes it', () => {
    const battle = setup()
    act(battle, 'a')
    tick(battle, 'a', 1, 'turnStart')
    tick(battle, 'b', 2, 'turnEnd')
    tick(battle, 'a', 3, 'turnEnd')
    expect(value(battle)).toBe(1)
    act(battle, 'a')
    tick(battle, 'a', 4, 'turnEnd')
    expect(value(battle)).toBe(1)
    tick(battle, 'a', 5, 'turnEnd')
    expect(value(battle)).toBe(0)
  })
})
