import { describe, expect, it } from 'vitest'
import { Amber } from './amber'
import { setup } from './coneHarness'

describe('Amber', () => {
  it('turns the extra DEF on below 50% HP, not at it', () => {
    const t = setup([{ key: 'w', cone: Amber }])
    expect(t.own('w')).toEqual({ hp50DefBuff: false })
    t.battle.party.takeDamage('w', 5000, t.battle.primary)
    expect(t.own('w')).toEqual({ hp50DefBuff: false })
    t.battle.party.takeDamage('w', 1, t.battle.primary)
    expect(t.own('w')).toEqual({ hp50DefBuff: true })
    t.battle.party.heal('w', 100, 'w')
    expect(t.own('w')).toEqual({ hp50DefBuff: false })
  })
  it('rejects a bad superimposition', () => {
    expect(() => setup([{ key: 'w', cone: Amber, level: 6 }])).toThrow(/superimposition/)
  })
})
