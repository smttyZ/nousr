import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { ADreamScentedInWheat } from './aDreamScentedInWheat'

describe('A Dream Scented in Wheat (21060)', () => {
  it('has no behaviour: everything is always on and Fribbels applies it', () => {
    const t = wearing(ADreamScentedInWheat, { path: 'Erudition' })
    t.act('ultimate')
    expect(t.state()).toEqual({})
  })
})
