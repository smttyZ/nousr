import { describe, expect, it } from 'vitest'
import { BoundlessChoreo } from './boundlessChoreo'
import { coneSetup } from './coneTestKit'

describe('Boundless Choreo (21044)', () => {
  it.each([['a slow', 'x.slow', -0.1], ['a DEF reduction', 'pela.exposed', undefined]] as const)('is on against %s', (_name, id, spdPct) => {
    const t = coneSetup(BoundlessChoreo, 'Nihility', { enemyCount: 2 })
    const first = t.enemy
    const second = t.battle.enemies.ids.find((id) => id !== first)!
    t.debuff('x.other')
    expect(t.own('enemyDefReducedSlowed', first)).toBe(false)
    t.debuff(id, spdPct === undefined ? {} : { spdPct })
    expect(t.own('enemyDefReducedSlowed', first)).toBe(true)
    expect(t.own('enemyDefReducedSlowed', second)).toBe(false)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(BoundlessChoreo, 'Hunt').instance()).toEqual({})
  })
})
