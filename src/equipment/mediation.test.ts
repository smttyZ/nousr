import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { Mediation } from './mediation'

describe('Mediation', () => {
  it('gives every ally 12 to 20 SPD for one of its turns, and tells the kernel while it lasts', () => {
    for (const [level, spd] of [[1, 12], [5, 20]] as const) {
      const t = setup([{ key: 'w', cone: Mediation, level }, { key: 'a' }])
      const flat = (u: string) => t.battle.timeline.modifiers.spdFlat(u)
      expect([flat('w'), flat('a')]).toEqual([spd, spd])
      expect(t.own('w')).toEqual({ initialSpdBuff: true })
      expect(t.told('w', 'a')).toEqual({ initialSpdBuff: true })
      // It drops at the END of the holder's first turn.
      t.inTurn('w', () => expect(flat('w')).toBe(spd))
      expect(flat('w')).toBe(0)
      expect(t.own('w')).toEqual({ initialSpdBuff: false })
      expect(flat('a')).toBe(spd)
      t.turn('a')
      expect(flat('a')).toBe(0)
      expect(t.told('w', 'a')).toEqual({ initialSpdBuff: false })
    }
  })
  it('stacks from two wearers', () => {
    const t = setup([{ key: 'w', cone: Mediation }, { key: 'v', cone: Mediation }])
    expect(t.battle.timeline.modifiers.spdFlat('w')).toBe(24)
  })
})
