import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { DartingArrow } from './dartingArrow'

describe('Darting Arrow (20007)', () => {
  it('never has the ATK of a defeat, even after attacks', () => {
    const t = wearing(DartingArrow, { path: 'Hunt' })
    expect(t.switches()).toEqual({ defeatedEnemyAtkBuff: false })
    t.act('basic')
    expect(t.switches()).toEqual({ defeatedEnemyAtkBuff: false })
  })
})
