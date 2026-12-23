import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { SeeYouAtTheEnd } from './seeYouAtTheEnd'

describe('See You at the End (21062)', () => {
  it('leaves Fribbels\' always-right switch alone', () => {
    const t = wearing(SeeYouAtTheEnd, { path: 'Hunt' })
    t.act('skill')
    expect(t.state()).toEqual({})
  })
})
