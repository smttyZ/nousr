import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { MeshingCogs } from './meshingCogs'

describe('Meshing Cogs', () => {
  const make = (level = 1) => setup([{ key: 'w', cone: MeshingCogs, level }, { key: 'a' }])
  it('gives 4 to 8 Energy after an attack, once per turn', () => {
    for (const [level, gain] of [[1, 4], [5, 8]] as const) {
      const t = make(level)
      t.act('w', 'basic')
      t.act('w', 'followUp')
      expect(t.energy('w')).toBeCloseTo(gain)
    }
  })
  it('resets at the end of any turn', () => {
    const t = make()
    t.act('w', 'basic')
    t.turn('a')
    t.act('w', 'basic')
    expect(t.energy('w')).toBeCloseTo(8)
  })
  it('gives it on being hit, shared with the attack in the same turn', () => {
    const t = make()
    t.hit('w')
    t.act('w', 'basic')
    expect(t.energy('w')).toBeCloseTo(4)
    t.turn('w')
    t.hit('a')
    expect(t.energy('w')).toBeCloseTo(4)
  })
  it('counts a chance of being hit at that chance, and only the rest after it', () => {
    const t = make()
    t.hit('w', 0.25)
    expect(t.energy('w')).toBeCloseTo(1)
    t.act('w', 'basic')
    expect(t.energy('w')).toBeCloseTo(4)
  })
  it('ignores an action that hits nothing, a trigger and another ally', () => {
    const t = make()
    t.act('w', 'skillQuiet')
    t.act('w', 'trigger')
    t.act('a', 'basic')
    expect(t.energy('w')).toBe(0)
  })
})
