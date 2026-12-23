import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { SeeYouAtTheWorldsEnd } from './seeYouAtTheWorldsEnd'

describe('See You at the World\'s End! (22009)', () => {
  it('has no behaviour: Fribbels counts the team itself', () => {
    const t = wearing(SeeYouAtTheWorldsEnd, { path: 'Elation' })
    t.act('basic')
    expect(t.state()).toEqual({})
  })
})
