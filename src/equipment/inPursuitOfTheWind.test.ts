import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { InPursuitOfTheWind } from './inPursuitOfTheWind'

describe('In Pursuit of the Wind', () => {
  it('is on for the wearer and the allies, for one copy only', () => {
    const t = setup([{ key: 'w', cone: InPursuitOfTheWind, level: 1 }, { key: 'v', cone: InPursuitOfTheWind, level: 5 }, { key: 'a' }])
    expect(t.told('v', 'a')).toEqual({ breakDmgBoost: true })
    expect(t.told('w', 'a')).toEqual({ breakDmgBoost: false })
    expect(t.own('v')).toEqual({ breakDmgBoost: true })
    expect(t.own('w')).toEqual({ breakDmgBoost: false })
  })
  it('goes with a downed wearer', () => {
    const t = setup([{ key: 'w', cone: InPursuitOfTheWind }, { key: 'a' }])
    t.kill('w')
    expect(t.told('w', 'a')).toEqual({ breakDmgBoost: false })
  })
  it('rejects a bad superimposition', () => {
    expect(() => setup([{ key: 'w', cone: InPursuitOfTheWind, level: 0 }])).toThrow(/superimposition/)
  })
})
