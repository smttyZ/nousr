import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { Cornucopia } from './cornucopia'

describe('Cornucopia', () => {
  it('has no behaviour of its own (Fribbels applies the healing to Skill and Ultimate heals)', () => {
    const t = setup([{ key: 'w', cone: Cornucopia, level: 5 }])
    expect(t.own('w')).toBeUndefined()
    expect(t.told('w', 'w')).toBeUndefined()
  })
})
