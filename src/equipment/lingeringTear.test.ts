import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { LingeringTear } from './lingeringTear'

describe('Lingering Tear (20024)', () => {
  it('CRIT DMG exactly while 10 or more Punchline is held', () => {
    const t = wearing(LingeringTear, { path: 'Elation' })
    const held = (n: number) => {
      Object.defineProperty(t.battle.elation, 'punchline', { get: () => n, configurable: true })
      return t.switches().cdBuff
    }
    expect([held(0), held(9), held(10), held(25), held(9)]).toEqual([false, false, true, true, false])
  })
})
