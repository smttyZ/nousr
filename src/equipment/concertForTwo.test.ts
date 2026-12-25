import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { ConcertForTwo } from './concertForTwo'

describe('Concert for Two', () => {
  const make = () => setup([{ key: 'w', cone: ConcertForTwo }, { key: 'a' }, { key: 'b' }, { key: 'c' }])
  it('counts the characters holding a shield, the wearer included', () => {
    const t = make()
    expect(t.own('w')).toEqual({ teammateShieldStacks: 0 })
    const give = (u: string) => t.battle.party.setShield(u, 's', 100, 'w')
    give('a')
    expect(t.own('w')).toEqual({ teammateShieldStacks: 1 })
    give('w')
    give('b')
    give('c')
    expect(t.own('w')).toEqual({ teammateShieldStacks: 4 })
    t.battle.party.setShield('a', 's', 0)
    expect(t.own('w')).toEqual({ teammateShieldStacks: 3 })
  })
  it('rejects a bad superimposition', () => {
    expect(() => setup([{ key: 'w', cone: ConcertForTwo, level: 6 }])).toThrow(/superimposition/)
  })
})
