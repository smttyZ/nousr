import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { RaceToTheHorizon } from './raceToTheHorizon'

function setup() {
  const t = wearing(RaceToTheHorizon, { path: 'Hunt', mates: ['a'] })
  return { ...t, stacks: () => t.switches().fuaCdStacks as number }
}

describe('Race to the Horizon (22008)', () => {
  it('a stack after each Follow-Up of the wearer, at most 10', () => {
    const t = setup()
    t.act('basic')
    t.act('followUp', 'a')
    expect(t.stacks()).toBe(0)
    for (let i = 1; i <= 12; i++) {
      t.act('followUp')
      expect(t.stacks()).toBe(Math.min(10, i))
    }
  })

  it('an action that hits nothing gives none; a counted Follow-Up does', () => {
    const t = setup()
    t.battle.performAction('w', 'heal', 'followUp', () => {})
    expect(t.stacks()).toBe(0)
    t.battle.countAsFollowUp((a) => a.actor === 'w' && a.kind === 'ultimate')
    t.act('ultimate')
    expect(t.stacks()).toBe(1)
  })

  it('2 turns, counted at turn end, restarted by a new stack', () => {
    const t = setup()
    t.act('followUp')
    t.endTurn()
    t.startTurn()
    t.endTurn('a')
    expect(t.stacks()).toBe(1)
    t.act('followUp')
    t.endTurn()
    expect(t.stacks()).toBe(2)
    t.endTurn()
    expect(t.stacks()).toBe(0)
  })
})
