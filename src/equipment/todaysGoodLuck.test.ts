import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { TodaysGoodLuck } from './todaysGoodLuck'

describe('Today\'s Good Luck (21065)', () => {
  it('a stack per Elation Skill of the wearer, at most 2, in that skill already, and it stays', () => {
    const t = wearing(TodaysGoodLuck, { path: 'Elation', mates: ['a'] })
    const stacks = () => t.switches().elationStacks
    const skill = (actor: string, during: () => void = () => {}) => t.battle.performAction(actor, 'elation_skill', 'elationSkill', during)
    t.act('ultimate')
    skill('a')
    expect(stacks()).toBe(0)
    let during: unknown
    skill('w', () => (during = stacks()))
    expect(during).toBe(1)
    skill('w')
    skill('w')
    expect(stacks()).toBe(2)
    t.endTurn()
    t.endTurn()
    expect(stacks()).toBe(2)
  })
})
