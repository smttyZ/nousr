import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { MutualDemise } from './mutualDemise'

describe('Mutual Demise (20016)', () => {
  it('is on only below 80% of Max HP, and off again after healing', () => {
    const t = coneSetup(MutualDemise, 'Destruction')
    expect(t.own('selfHp80CrBuff')).toBe(false)
    t.battle.party.consumeHp('w', 2000)
    expect(t.own('selfHp80CrBuff')).toBe(false)
    t.battle.party.consumeHp('w', 1)
    expect(t.own('selfHp80CrBuff')).toBe(true)
    t.battle.party.heal('w', 1, 'w')
    expect(t.own('selfHp80CrBuff')).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(MutualDemise, 'Hunt').instance()).toEqual({})
  })
})
