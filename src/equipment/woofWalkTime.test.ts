import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { WoofWalkTime } from './woofWalkTime'

describe('Woof! Walk Time! (21026)', () => {
  it.each(['burn', 'bleed'] as const)('is on against an enemy under %s', (type) => {
    const t = coneSetup(WoofWalkTime, 'Destruction', { enemyCount: 2 })
    const second = t.battle.enemies.ids.find((id) => id !== t.enemy)!
    t.battle.dots.define('x.dot', { types: [type] })
    expect(t.own('enemyBurnedBleeding')).toBe(false)
    t.debuff('x.dot')
    expect(t.own('enemyBurnedBleeding')).toBe(true)
    expect(t.own('enemyBurnedBleeding', second)).toBe(false)
  })

  it('a Shock or Wind Shear is not enough', () => {
    const t = coneSetup(WoofWalkTime, 'Destruction')
    t.battle.dots.define('x.dot', { types: ['shock', 'windShear'] })
    t.debuff('x.dot')
    expect(t.own('enemyBurnedBleeding')).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(WoofWalkTime, 'Hunt').instance()).toEqual({})
  })
})
