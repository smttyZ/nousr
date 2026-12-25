import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { Loop } from './loop'

describe('Loop (20011)', () => {
  it('is on only against an enemy with a SPD-reducing debuff', () => {
    const t = coneSetup(Loop, 'Nihility', { enemyCount: 2 })
    const first = t.enemy
    const second = t.battle.enemies.ids.find((id) => id !== first)!
    expect(t.own('enemySlowedDmgBuff', first)).toBe(false)
    t.debuff('x.other')
    expect(t.own('enemySlowedDmgBuff', first)).toBe(false)
    t.debuff('x.slow', { spdPct: -0.1 })
    expect(t.own('enemySlowedDmgBuff', first)).toBe(true)
    expect(t.own('enemySlowedDmgBuff', second)).toBe(false)
    t.battle.timeline.modifiers.remove(first, 'x.slow')
    expect(t.own('enemySlowedDmgBuff', first)).toBe(false)
  })

  it('an uncertain slow is not a certain one outside a priced world', () => {
    const t = coneSetup(Loop, 'Nihility')
    t.debuff('x.slow', { spdPct: -0.1, chance: 0.5 })
    expect(t.own('enemySlowedDmgBuff')).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(Loop, 'Hunt').instance()).toEqual({})
  })
})
