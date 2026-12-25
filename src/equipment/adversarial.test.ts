import { describe, expect, it } from 'vitest'
import { Adversarial } from './adversarial'
import { wearing } from './conesBTestKit'

describe('Adversarial (20014)', () => {
  it('never has the SPD of a defeat, even after attacks', () => {
    const t = wearing(Adversarial, { path: 'Hunt' })
    expect(t.switches()).toEqual({ defeatedEnemySpdBuff: false })
    t.act('basic')
    expect(t.switches()).toEqual({ defeatedEnemySpdBuff: false })
  })
})
