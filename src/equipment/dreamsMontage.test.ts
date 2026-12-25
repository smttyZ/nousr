import { describe, expect, it, vi } from 'vitest'
import { setup } from './coneHarness'
import { DreamsMontage } from './dreamsMontage'

describe("Dream's Montage", () => {
  const make = (level = 1) => {
    const t = setup([{ key: 'w', cone: DreamsMontage, level }, { key: 'a', speed: 150 }])
    const broken = vi.spyOn(t.battle.enemies, 'isBroken').mockReturnValue(true)
    return { ...t, broken }
  }
  it('gives 3 to 5 Energy after an attack on a broken enemy, twice per wearer turn', () => {
    for (const [level, gain] of [[1, 3], [5, 5]] as const) {
      const t = make(level)
      t.act('w', 'basic')
      expect(t.energy('w')).toBeCloseTo(gain)
      t.act('w', 'followUp')
      t.act('w', 'basic')
      expect(t.energy('w')).toBeCloseTo(2 * gain)
    }
  })
  it('counts again only from the wearer\'s turn start, not another\'s', () => {
    const t = make()
    t.act('w', 'basic')
    t.act('w', 'basic')
    t.turn('a')
    t.act('w', 'basic')
    expect(t.energy('w')).toBeCloseTo(6)
    t.turn('w')
    t.act('w', 'basic')
    expect(t.energy('w')).toBeCloseTo(9)
  })
  it('gives nothing against an unbroken enemy, on a quiet action or a trigger', () => {
    const t = make()
    t.act('w', 'skillQuiet')
    t.act('w', 'trigger')
    t.act('a', 'basic')
    t.broken.mockReturnValue(false)
    t.act('w', 'basic')
    expect(t.energy('w')).toBe(0)
  })
})
