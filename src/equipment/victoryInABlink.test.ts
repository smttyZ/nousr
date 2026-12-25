import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { VictoryInABlink } from './victoryInABlink'

function make() {
  const t = coneSetup(VictoryInABlink, 'Remembrance')
  const memo = t.memo('w')
  const buff = () => t.attacker().lightConeConditionals!.teamDmgBuff
  const mate = () => t.teammate().lightConeConditionals!.teamDmgBuff
  return { ...t, memoId: memo, buff, mate }
}

describe('Victory In a Blink (21050)', () => {
  it('a memosprite ability on an ally buffs every character', () => {
    const t = make()
    expect([t.buff(), t.mate()]).toEqual([false, false])
    t.act(t.memoId, 'skill', { attack: false })
    expect([t.buff(), t.mate()]).toEqual([true, true])
  })

  it('an attack of the memosprite, the wearer\'s own action and a trigger give none', () => {
    const t = make()
    t.act(t.memoId, 'skill')
    t.act('w', 'skill', { attack: false })
    t.act(t.memoId, 'trigger', { attack: false })
    expect([t.buff(), t.mate()]).toEqual([false, false])
  })

  it('lasts 3 of each character\'s own turns, counted at their end', () => {
    const t = make()
    t.act(t.memoId, 'skill', { attack: false })
    t.turn('w')
    t.turn('w')
    t.turn('w', () => expect(t.buff()).toBe(true))
    expect(t.buff()).toBe(false)
    // The teammate holds its own, and has had only 2 turns.
    expect(t.mate()).toBe(true)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(VictoryInABlink, 'Hunt').instance()).toEqual({})
  })
})
