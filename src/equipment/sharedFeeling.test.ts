import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { SharedFeeling } from './sharedFeeling'

describe('Shared Feeling', () => {
  it('gives every ally 2 to 4 Energy on the wearer\'s Skill, not on anything else', () => {
    for (const [level, gain] of [[1, 2], [5, 4]] as const) {
      const t = setup([{ key: 'w', cone: SharedFeeling, level }, { key: 'a' }])
      t.act('w', 'basic')
      t.act('a', 'skill')
      expect(t.energy('a')).toBe(0)
      t.act('w', 'skill')
      expect([t.energy('w'), t.energy('a')]).toEqual([gain, gain])
    }
  })
})
