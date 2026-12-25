import { describe, expect, it } from 'vitest'
import { Arrows } from './arrows'
import { wearing } from './conesBTestKit'

describe('Arrows (20000)', () => {
  it('CRIT Rate from the start, for 3 of the wearer\'s turns, counted at turn end', () => {
    const t = wearing(Arrows, { path: 'Hunt', mates: ['a'] })
    expect(t.switches()).toEqual({ critBuff: true })
    t.endTurn()
    t.endTurn()
    t.endTurn('a')
    t.startTurn()
    expect(t.switches()).toEqual({ critBuff: true })
    t.endTurn()
    expect(t.switches()).toEqual({ critBuff: false })
  })

  it('does nothing for another Path', () => {
    expect(wearing(Arrows, { path: 'Harmony' }).state()).toEqual({})
  })
})
