import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { PoisedToBloom } from './poisedToBloom'

describe('Poised to Bloom', () => {
  it('is on for one copy only', () => {
    const t = setup([{ key: 'w', cone: PoisedToBloom, level: 2 }, { key: 'v', cone: PoisedToBloom, level: 4 }, { key: 'a' }])
    expect(t.told('v', 'a')).toEqual({ cdBuff: true })
    expect(t.told('w', 'a')).toEqual({ cdBuff: false })
    expect(t.own('v')).toEqual({ cdBuff: true })
    expect(t.own('w')).toEqual({ cdBuff: false })
  })
  it('stays after a downed wearer (given on entry, never removed)', () => {
    const t = setup([{ key: 'w', cone: PoisedToBloom }, { key: 'a' }])
    t.kill('w')
    expect(t.told('w', 'a')).toEqual({ cdBuff: true })
  })
  it('rejects a bad superimposition', () => {
    expect(() => setup([{ key: 'w', cone: PoisedToBloom, level: 6 }])).toThrow(/superimposition/)
  })
})
