import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { FinalVictor } from './finalVictor'

function setup(crit: number, enemyCount = 1) {
  const t = wearing(FinalVictor, { path: 'Hunt', stats: { CR: crit }, enemyCount, mates: ['a'] })
  const stacks = () => t.switches().goodFortuneStacks as number
  return { ...t, stacks }
}

describe('Final Victor (21037)', () => {
  it('one stack per CRIT hit, at most 4, after the attack that earned them', () => {
    const t = setup(1)
    expect(t.stacks()).toBe(0)
    for (const expected of [1, 2, 3, 4, 4]) {
      t.act('basic')
      expect(t.stacks()).toBe(expected)
    }
  })

  it('counts hits, as an expected number of stacks under the cap', () => {
    const t = setup(0.5)
    t.act('skill', 'w', [{ shape: 'single', scaling: 1, hit: 0 }, { shape: 'single', scaling: 1, hit: 0 }])
    expect(t.stacks()).toBeCloseTo(1)
    const five = setup(0.5, 5)
    five.act('ultimate', 'w', [{ shape: 'aoe', scaling: 1, hit: 0 }])
    // Binomial(5, 0.5) capped at 4: 2.5 minus the 1/32 chance of the fifth.
    expect(five.stacks()).toBeCloseTo(2.5 - 1 / 32)
  })

  it('a share of a hit is a share of a stack', () => {
    const t = setup(1)
    t.act('skill', 'w', [{ shape: 'single', scaling: 1, hit: 0, random: { hits: 1, chance: 0.5 } }])
    expect(t.stacks()).toBeCloseTo(0.5)
  })

  it('no CRIT, no stacks; a teammate\'s hits give none', () => {
    const t = setup(0)
    t.act('basic')
    expect(t.stacks()).toBe(0)
    const u = setup(1)
    u.act('basic', 'a')
    expect(u.stacks()).toBe(0)
  })

  it('removed at the end of the wearer\'s turn, not at its start or at a teammate\'s end', () => {
    const t = setup(1)
    t.act('basic')
    t.endTurn('a')
    t.startTurn()
    expect(t.stacks()).toBe(1)
    t.endTurn()
    expect(t.stacks()).toBe(0)
  })
})
