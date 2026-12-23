import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { SubscribeForMore } from './subscribeForMore'

describe('Subscribe for More! (21017)', () => {
  it('the extra DMG only at full Energy', () => {
    const t = wearing(SubscribeForMore, { path: 'Hunt', maxEnergy: 100 })
    t.battle.party.setEnergy('w', 99)
    expect(t.switches()).toEqual({ maxEnergyDmgBoost: false })
    t.battle.party.setEnergy('w', 100)
    expect(t.switches()).toEqual({ maxEnergyDmgBoost: true })
    t.battle.party.setEnergy('w', 0)
    expect(t.switches()).toEqual({ maxEnergyDmgBoost: false })
  })

  it('no Energy bar is never full', () => {
    expect(wearing(SubscribeForMore, { path: 'Hunt', maxEnergy: 0 }).switches()).toEqual({ maxEnergyDmgBoost: false })
  })
})
