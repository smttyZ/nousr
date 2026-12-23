import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { ForTomorrowsJourney } from './forTomorrowsJourney'

describe("For Tomorrow's Journey", () => {
  const make = () => setup([{ key: 'w', cone: ForTomorrowsJourney }])
  it('is off until an Ultimate, and a Skill does not give it', () => {
    const t = make()
    t.act('w', 'skill')
    expect(t.own('w')).toEqual({ ultDmgBuff: false })
    t.act('w', 'ultimate')
    expect(t.own('w')).toEqual({ ultDmgBuff: true })
  })
  it('used between turns, ends at the end of the next turn', () => {
    const t = make()
    t.act('w', 'ultimate')
    t.inTurn('w', () => expect(t.own('w')).toEqual({ ultDmgBuff: true }))
    expect(t.own('w')).toEqual({ ultDmgBuff: false })
  })
  it('used during its own turn, lasts through the next one', () => {
    const t = make()
    t.inTurn('w', () => t.act('w', 'ultimate'))
    expect(t.own('w')).toEqual({ ultDmgBuff: true })
    t.turn('w')
    expect(t.own('w')).toEqual({ ultDmgBuff: false })
  })
  it('rejects a bad superimposition', () => {
    expect(() => setup([{ key: 'w', cone: ForTomorrowsJourney, level: 6 }])).toThrow(/superimposition/)
  })
})
