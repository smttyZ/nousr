import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { JourneyForeverPeaceful } from './journeyForeverPeaceful'

describe('Journey, Forever Peaceful', () => {
  const make = () => setup([{ key: 'w', cone: JourneyForeverPeaceful }, { key: 'a' }])
  it('is on only for an ally that holds a shield, read per ally', () => {
    const t = make()
    expect(t.told('w', 'a')).toEqual({ dmgBoost: false })
    expect(t.own('w')).toEqual({ dmgBoost: false })
    t.battle.party.setShield('a', 's', 100, 'w')
    expect(t.told('w', 'a')).toEqual({ dmgBoost: true })
    expect(t.own('w')).toEqual({ dmgBoost: false })
    t.battle.party.setShield('w', 's', 100, 'w')
    expect(t.own('w')).toEqual({ dmgBoost: true })
  })
  it('goes with a downed wearer', () => {
    const t = make()
    t.battle.party.setShield('a', 's', 100, 'w')
    t.kill('w')
    expect(t.told('w', 'a')).toEqual({ dmgBoost: false })
  })
})
