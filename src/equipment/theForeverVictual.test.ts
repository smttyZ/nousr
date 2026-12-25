import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { TheForeverVictual } from './theForeverVictual'

describe('The Forever Victual', () => {
  it('counts a stack after each Skill, at most 3, which never run out', () => {
    const t = setup([{ key: 'w', cone: TheForeverVictual }, { key: 'a' }])
    expect(t.own('w')).toEqual({ atkStacks: 0 })
    t.act('w', 'basic')
    t.act('a', 'skill')
    expect(t.own('w')).toEqual({ atkStacks: 0 })
    for (const n of [1, 2, 3, 3]) {
      t.act('w', 'skill')
      expect(t.own('w')).toEqual({ atkStacks: n })
    }
    t.turn('w')
    t.turn('w')
    expect(t.own('w')).toEqual({ atkStacks: 3 })
  })
  it('rejects a bad superimposition', () => {
    expect(() => setup([{ key: 'w', cone: TheForeverVictual, level: 6 }])).toThrow(/superimposition/)
  })
})
