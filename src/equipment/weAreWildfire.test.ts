import { describe, expect, it } from 'vitest'
import { OHB, setup } from './coneHarness'
import { WeAreWildfire } from './weAreWildfire'

describe('We Are Wildfire', () => {
  const taken = (t: ReturnType<typeof setup>, who: string) => t.battle.party.damageTakenMultiplier(who)
  it('takes 8% to 16% off every ally\'s damage, for 5 of its turns counted at their start', () => {
    for (const [level, cut] of [[1, 0.08], [5, 0.16]] as const) {
      const t = setup([{ key: 'w', cone: WeAreWildfire, level }, { key: 'a' }])
      expect(taken(t, 'w')).toBeCloseTo(1 - cut)
      expect(taken(t, 'a')).toBeCloseTo(1 - cut)
      for (let i = 0; i < 4; i++) t.turn('a')
      expect(taken(t, 'a')).toBeCloseTo(1 - cut)
      t.inTurn('a', () => expect(taken(t, 'a')).toBe(1))
    }
  })
  it('two wearers stack', () => {
    const t = setup([{ key: 'w', cone: WeAreWildfire }, { key: 'v', cone: WeAreWildfire }])
    expect(taken(t, 'w')).toBeCloseTo(0.92 * 0.92)
  })
  it('heals 30% to 50% of the HP missing as the battle starts', () => {
    for (const [level, share] of [[1, 0.3], [5, 0.5]] as const) {
      const t = setup([{ key: 'w', cone: WeAreWildfire, level }, { key: 'a' }])
      t.battle.party.takeDamage('a', 4000, t.battle.primary)
      expect(t.battle.party.get('a').hp).toBeCloseTo(6000)
      t.turn('w')
      expect(t.battle.party.get('a').hp).toBeCloseTo(6000 + share * 4000 * (1 + OHB))
      expect(t.battle.party.get('w').hp).toBe(10_000)
    }
  })
})
