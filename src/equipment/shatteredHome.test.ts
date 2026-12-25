import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { ShatteredHome } from './shatteredHome'

describe('Shattered Home (20009)', () => {
  it('is on while the enemy is above 50% HP, not at it or below', () => {
    const t = coneSetup(ShatteredHome, 'Destruction')
    const { max } = t.battle.enemyHp(t.enemy)
    expect(t.own('enemyHp50Buff')).toBe(true)
    t.battle.enemies.takeDamage(t.enemy, max / 2 - 1)
    expect(t.own('enemyHp50Buff')).toBe(true)
    t.battle.enemies.takeDamage(t.enemy, 1)
    expect(t.own('enemyHp50Buff')).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(ShatteredHome, 'Hunt').instance()).toEqual({})
  })
})
