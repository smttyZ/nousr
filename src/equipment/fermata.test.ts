import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { Fermata } from './fermata'

describe('Fermata (21022)', () => {
  it.each(['shock', 'windShear'] as const)('is on against an enemy under %s', (type) => {
    const t = coneSetup(Fermata, 'Nihility', { enemyCount: 2 })
    const first = t.enemy
    const second = t.battle.enemies.ids.find((id) => id !== first)!
    t.battle.dots.define('x.dot', { types: [type] })
    expect(t.own('enemyShockWindShear', first)).toBe(false)
    t.debuff('x.dot')
    expect(t.own('enemyShockWindShear', first)).toBe(true)
    expect(t.own('enemyShockWindShear', second)).toBe(false)
  })

  it('a Burn or a Bleed is not enough, nor a debuff that is no DoT', () => {
    const t = coneSetup(Fermata, 'Nihility')
    t.battle.dots.define('x.dot', { types: ['burn', 'bleed'] })
    t.debuff('x.dot')
    t.debuff('x.other')
    expect(t.own('enemyShockWindShear')).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(Fermata, 'Hunt').instance()).toEqual({})
  })
})
