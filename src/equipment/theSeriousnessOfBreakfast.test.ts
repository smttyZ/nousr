import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { TheSeriousnessOfBreakfast } from './theSeriousnessOfBreakfast'

describe('The Seriousness of Breakfast (21027)', () => {
  it('never has a stack of a defeat', () => {
    const t = wearing(TheSeriousnessOfBreakfast, { path: 'Erudition' })
    t.act('basic')
    expect(t.switches()).toEqual({ defeatedEnemyAtkStacks: 0 })
  })
})
