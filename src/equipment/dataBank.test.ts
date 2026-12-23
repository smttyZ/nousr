import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { DataBank } from './dataBank'

describe('Data Bank (20006)', () => {
  it('has no behaviour: Fribbels applies the Ultimate DMG, always on', () => {
    const t = wearing(DataBank, { path: 'Erudition' })
    t.act('ultimate')
    expect(t.state()).toEqual({})
  })
})
