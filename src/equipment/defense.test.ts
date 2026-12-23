import { describe, expect, it } from 'vitest'
import { OHB, setup } from './coneHarness'
import { Defense } from './defense'

describe('Defense', () => {
  it('heals the wearer 18% to 30% of Max HP, with Outgoing Healing, on its Ultimate only', () => {
    for (const [level, share] of [[1, 0.18], [5, 0.3]] as const) {
      const t = setup([{ key: 'w', cone: Defense, level }, { key: 'a' }])
      const hp = () => t.battle.party.get('w').hp
      t.battle.party.takeDamage('w', 9000, t.battle.primary)
      t.act('w', 'skill')
      t.act('a', 'ultimate')
      expect(hp()).toBeCloseTo(1000)
      t.act('w', 'ultimate')
      expect(hp()).toBeCloseTo(1000 + share * 10_000 * (1 + OHB))
    }
  })
})
