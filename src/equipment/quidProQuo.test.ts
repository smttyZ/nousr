import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { QuidProQuo } from './quidProQuo'

describe('Quid Pro Quo', () => {
  const make = (level = 1) => setup([{ key: 'w', cone: QuidProQuo, level }, { key: 'a' }, { key: 'b' }, { key: 'n', maxEnergy: 0 }])
  it('gives 8 to 16 Energy at the wearer\'s turn start, split over the eligible others', () => {
    for (const [level, total] of [[1, 8], [5, 16]] as const) {
      const t = make(level)
      t.turn('w')
      expect([t.energy('w'), t.energy('a'), t.energy('b'), t.energy('n')]).toEqual([0, total / 2, total / 2, 0])
    }
  })
  it('leaves out an ally at 50% or more, and does nothing on another\'s turn', () => {
    const t = make()
    t.battle.party.setEnergy('a', 50)
    t.turn('w')
    expect([t.energy('a'), t.energy('b')]).toEqual([50, 8])
    t.turn('a')
    expect(t.energy('b')).toBe(8)
  })
  it('does nothing when nobody is eligible', () => {
    const t = setup([{ key: 'w', cone: QuidProQuo }])
    t.turn('w')
    expect(t.energy('w')).toBe(0)
  })
})
