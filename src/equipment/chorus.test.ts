import { describe, expect, it } from 'vitest'
import { Chorus } from './chorus'
import { setup } from './coneHarness'

describe('Chorus', () => {
  it('is on for the wearer and the allies, and rejects a bad superimposition', () => {
    const t = setup([{ key: 'w', cone: Chorus, level: 5 }, { key: 'a' }])
    expect(t.own('w')).toEqual({ inBattleAtkBuff: true })
    expect(t.told('w', 'a')).toEqual({ inBattleAtkBuff: true })
    expect(() => setup([{ key: 'w', cone: Chorus, level: 6 }])).toThrow(/superimposition must be 1 to 5/)
  })
  it('counts one copy only: the higher superimposition, else the leftmost', () => {
    const t = setup([{ key: 'w', cone: Chorus, level: 1 }, { key: 'v', cone: Chorus, level: 3 }, { key: 'u', cone: Chorus, level: 3 }])
    expect([t.own('w'), t.own('v'), t.own('u')].map((c) => c!.inBattleAtkBuff)).toEqual([false, true, false])
    expect([t.told('w', 'u'), t.told('v', 'u')].map((c) => c!.inBattleAtkBuff)).toEqual([false, true])
  })
  it('goes with a downed wearer, and the other copy takes over', () => {
    const t = setup([{ key: 'w', cone: Chorus }, { key: 'v', cone: Chorus }, { key: 'a' }])
    t.kill('w')
    expect(t.told('w', 'a')).toEqual({ inBattleAtkBuff: false })
    expect(t.told('v', 'a')).toEqual({ inBattleAtkBuff: true })
  })
})
