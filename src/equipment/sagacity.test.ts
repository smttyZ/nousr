import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { Sagacity } from './sagacity'

describe('Sagacity (20020)', () => {
  it('ATK from the Ultimate itself, for 2 turns counted at turn end', () => {
    const t = wearing(Sagacity, { path: 'Erudition', mates: ['a'] })
    const on = () => t.switches().postUltAtkBuff
    let during: unknown
    t.battle.timeline.bus.on('damageDealt', () => (during = on()))
    t.act('basic')
    t.act('ultimate', 'a')
    expect(on()).toBe(false)
    t.act('ultimate')
    expect(during).toBe(true)
    t.endTurn()
    t.startTurn()
    t.endTurn('a')
    expect(on()).toBe(true)
    t.endTurn()
    expect(on()).toBe(false)
  })
})
