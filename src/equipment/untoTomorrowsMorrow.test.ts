import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { UntoTomorrowsMorrow } from './untoTomorrowsMorrow'

describe("Unto Tomorrow's Morrow", () => {
  const make = () => setup([{ key: 'w', cone: UntoTomorrowsMorrow }, { key: 'a' }])
  it('is on for an ally at 50% HP or more, read per ally', () => {
    const t = make()
    t.battle.party.takeDamage('a', 5000, t.battle.primary)
    expect(t.told('w', 'a')).toEqual({ hp50DmgBoost: true })
    t.battle.party.takeDamage('a', 1, t.battle.primary)
    expect(t.told('w', 'a')).toEqual({ hp50DmgBoost: false })
    expect(t.own('w')).toEqual({ hp50DmgBoost: true })
    t.battle.party.takeDamage('w', 6000, t.battle.primary)
    expect(t.own('w')).toEqual({ hp50DmgBoost: false })
  })
  it('goes with a downed wearer', () => {
    const t = make()
    t.kill('w')
    expect(t.told('w', 'a')).toEqual({ hp50DmgBoost: false })
  })
})
