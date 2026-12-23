import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { GeniusesRepose } from './geniusesRepose'

describe('Geniuses\' Repose (21020)', () => {
  it('never has the CRIT DMG of a defeat', () => {
    const t = wearing(GeniusesRepose, { path: 'Erudition' })
    t.act('basic')
    expect(t.switches()).toEqual({ defeatedEnemyCdBuff: false })
  })
})
