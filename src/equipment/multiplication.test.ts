import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { Multiplication } from './multiplication'

describe('Multiplication', () => {
  it('advances the wearer by 12% to 20% after its Basic ATK only', () => {
    for (const [level, share] of [[1, 0.12], [5, 0.2]] as const) {
      const t = setup([{ key: 'w', cone: Multiplication, level }, { key: 'a' }])
      const gauge = () => t.battle.timeline.gauge('w')
      const before = gauge()
      t.act('w', 'skill')
      t.act('w', 'ultimate')
      t.act('a', 'basic')
      expect(gauge()).toBe(before)
      t.act('w', 'basic')
      expect(before - gauge()).toBeCloseTo(share * 10_000)
    }
  })
  it('rejects a bad superimposition', () => {
    expect(() => setup([{ key: 'w', cone: Multiplication, level: 6 }])).toThrow(/superimposition/)
  })
})
