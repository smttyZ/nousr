import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { FineFruit } from './fineFruit'

describe('Fine Fruit', () => {
  it('gives every ally 6 to 12 Energy as the battle starts', () => {
    for (const [level, gain] of [[1, 6], [2, 7.5], [5, 12]] as const) {
      const t = setup([{ key: 'w', cone: FineFruit, level }, { key: 'a' }])
      expect([t.energy('w'), t.energy('a')]).toEqual([gain, gain])
    }
  })
  it('two wearers each give it', () => {
    const t = setup([{ key: 'w', cone: FineFruit }, { key: 'v', cone: FineFruit }])
    expect(t.energy('w')).toBe(12)
  })
})
