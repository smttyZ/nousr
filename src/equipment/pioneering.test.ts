import { describe, expect, it } from 'vitest'
import { OHB, setup } from './coneHarness'
import { Pioneering } from './pioneering'

describe('Pioneering', () => {
  it('heals the wearer 12% to 20% of Max HP when the wearer breaks, not an ally', () => {
    for (const [level, share] of [[1, 0.12], [5, 0.2]] as const) {
      const t = setup([{ key: 'w', cone: Pioneering, level }, { key: 'a' }])
      const hp = () => t.battle.party.get('w').hp
      const broke = (attacker: string) => t.battle.timeline.bus.emit('weaknessBroken', { enemy: t.battle.primary, attacker, element: 'Fire', at: 0, cycle: 1 })
      t.battle.party.takeDamage('w', 9000, t.battle.primary)
      broke('a')
      expect(hp()).toBeCloseTo(1000)
      broke('w')
      expect(hp()).toBeCloseTo(1000 + share * 10_000 * (1 + OHB))
    }
  })
})
