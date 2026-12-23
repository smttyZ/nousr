import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { TheDayTheCosmosFell } from './theDayTheCosmosFell'

const AOE = [{ shape: 'aoe' as const, scaling: 1, hit: 0 }]

function setup(enemyCount = 3) {
  const t = wearing(TheDayTheCosmosFell, { path: 'Erudition', enemyCount, mates: ['a'] })
  return { ...t, on: () => t.switches().cdBuffActive }
}

describe('The Day The Cosmos Fell (21040)', () => {
  it('after an attack on 2 or more weak enemies, not on that attack', () => {
    const t = setup()
    let during: unknown
    t.battle.timeline.bus.on('damageDealt', () => (during = t.on()))
    t.act('skill', 'w', AOE)
    expect(during).toBe(false)
    expect(t.on()).toBe(true)
  })

  it('one enemy hit is not enough, nor a teammate\'s attack', () => {
    const t = setup()
    t.act('basic')
    t.act('skill', 'a', AOE)
    expect(t.on()).toBe(false)
    const one = setup(1)
    one.act('skill', 'w', AOE)
    expect(one.on()).toBe(false)
  })

  it('a random-target attack gives the buff with the chance 2 enemies were hit', () => {
    const t = setup()
    t.act('skill', 'w', [{ shape: 'bounce', scaling: 1, hit: 0, hits: 2 }])
    expect(t.battle.presence('w', 'lightcone.21040.cd:w')).toBeCloseTo(2 / 3)
  })

  it('an attack of the wearer inside a teammate\'s action counts when that action ends', () => {
    const t = setup()
    t.battle.performAction('a', 'skill', 'skill', () => {
      t.battle.attack({ attacker: 'w', ability: 'SKILL', parts: AOE })
    })
    expect(t.on()).toBe(true)
  })

  it('2 turns counted at turn end', () => {
    const t = setup()
    t.act('skill', 'w', AOE)
    t.endTurn()
    t.startTurn()
    t.endTurn('a')
    expect(t.on()).toBe(true)
    t.endTurn()
    expect(t.on()).toBe(false)
  })
})
