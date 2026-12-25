import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { TomorrowTogether } from './tomorrowTogether'

function setup() {
  const t = wearing(TomorrowTogether, { path: 'Elation', mates: ['a'] })
  const mine = () => t.switches().elationBuff
  const theirs = () => t.teammateState('a').lightConeConditionals!.elationBuff
  return { ...t, mine, theirs }
}

describe('Tomorrow, Together (22007)', () => {
  it('after the wearer\'s Ultimate, on every ally, not on the Ultimate itself', () => {
    const t = setup()
    t.act('ultimate', 'a')
    t.act('skill')
    expect([t.mine(), t.theirs()]).toEqual([false, false])
    let during: unknown
    t.battle.timeline.bus.on('damageDealt', () => (during = t.mine()))
    t.act('ultimate')
    expect(during).toBe(false)
    expect([t.mine(), t.theirs()]).toEqual([true, true])
  })

  it('each ally keeps it until the end of its own next turn', () => {
    const t = setup()
    t.act('ultimate')
    t.startTurn('a')
    expect(t.theirs()).toBe(true)
    t.endTurn('a')
    expect([t.mine(), t.theirs()]).toEqual([true, false])
    t.endTurn()
    expect(t.mine()).toBe(false)
  })
})
