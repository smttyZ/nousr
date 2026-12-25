import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { ALittleGetaway } from './aLittleGetaway'

describe('A Little Getaway (21066)', () => {
  it('has no behaviour: Fribbels limits the DEF ignore to Elation Skills itself', () => {
    const t = wearing(ALittleGetaway, { path: 'Elation' })
    t.act('basic')
    expect(t.state()).toEqual({})
  })
})
