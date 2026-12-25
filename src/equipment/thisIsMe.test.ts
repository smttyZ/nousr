import { describe, expect, it } from 'vitest'
import type { HitPart } from '../battle/battle'
import { wearing } from './conesBTestKit'
import { ThisIsMe } from './thisIsMe'

const setup = (path: 'Preservation' | 'Hunt' = 'Preservation', superimposition = 1) => {
  const t = wearing(ThisIsMe, { path, superimposition, enemyCount: 3, mates: ['a'] })
  const log: Array<[string, string, number]> = []
  t.battle.timeline.bus.on('damageDealt', (d) => log.push([d.ability, d.enemy, Math.round(d.damage)]))
  const extra = () => log.filter(([ability]) => ability === 'EXTRA').map(([, enemy, damage]) => [enemy, damage])
  return { ...t, log, extra }
}
const aoe: HitPart[] = [{ shape: 'aoe', scaling: 1, hit: 0 }]

describe('This Is Me! (21030)', () => {
  it.each([[1, 600], [3, 900], [5, 1200]])('S%i: every enemy the Ultimate hits takes the DEF damage once, before the Ultimate\'s own', (s, damage) => {
    const t = setup('Preservation', s)
    t.act('ultimate', 'w', aoe)
    expect(t.log.slice(0, 3)).toEqual([['EXTRA', 'enemy1', damage], ['EXTRA', 'enemy2', damage], ['EXTRA', 'enemy3', damage]])
    expect(t.log.slice(3).map(([ability]) => ability)).toEqual(['ULT', 'ULT', 'ULT'])
  })

  it('asks for a copy of the Ultimate\'s own hit on DEF, only while it is dealt', () => {
    const t = setup()
    t.act('ultimate', 'w', [{ shape: 'aoe', scaling: 1, hit: 0 }])
    const asked = t.requests.filter((r) => r.extraHits !== undefined)
    expect(asked[0]!.extraHits).toEqual([{ id: 'lightcone.21030.def', damageType: 'SAME', copyOf: { ability: 'ULT', hit: 0 }, scalingStat: 'DEF', multiple: 1 }])
    expect(t.state()).toEqual({ lightConeConditionals: { defScalingUltDmg: false } })
  })

  it('once per enemy in one Ultimate, again in the next', () => {
    const t = setup()
    const ultimate = () => t.battle.performAction('w', 'ultimate', 'ultimate', () => {
      t.battle.attack({ attacker: 'w', ability: 'ULT', parts: [{ shape: 'single', target: 'enemy1', scaling: 1, hit: 0 }] })
      t.battle.attack({ attacker: 'w', ability: 'ULT', parts: aoe })
    })
    ultimate()
    expect(t.extra()).toEqual([['enemy1', 600], ['enemy2', 600], ['enemy3', 600]])
    ultimate()
    expect(t.extra()).toHaveLength(6)
  })

  it('a random hit gives its chance of it, and a later one the chance it was not hit before', () => {
    const t = setup()
    const bounce: HitPart[] = [{ shape: 'bounce', scaling: 1, hits: 1, hit: 0 }]
    t.battle.performAction('w', 'ultimate', 'ultimate', () => {
      t.battle.attack({ attacker: 'w', ability: 'ULT', parts: bounce })
      t.battle.attack({ attacker: 'w', ability: 'ULT', parts: bounce })
    })
    // 600 x 1/3, then 600 x 1/3 x 2/3.
    expect(t.extra()).toEqual([['enemy1', 200], ['enemy2', 200], ['enemy3', 200], ['enemy1', 133], ['enemy2', 133], ['enemy3', 133]])
  })

  it('nothing on other abilities, a teammate\'s Ultimate, additional parts, or an Ultimate that does not attack', () => {
    const t = setup()
    t.act('basic')
    t.act('skill')
    t.act('followUp')
    t.act('ultimate', 'a')
    t.battle.performAction('w', 'ultimate', 'ultimate', () => {
      t.battle.attack({ attacker: 'a', ability: 'ULT', parts: aoe })
      t.battle.attack({ attacker: 'w', ability: 'ULT', parts: [{ shape: 'aoe', scaling: 1, hit: 0, additional: true }] })
    })
    // Another kind of damage during the Ultimate, and an Ultimate's hit outside of one.
    t.battle.performAction('w', 'ultimate', 'ultimate', () => void t.battle.attack({ attacker: 'w', ability: 'FUA', parts: aoe }))
    t.battle.attack({ attacker: 'w', ability: 'ULT', parts: aoe })
    expect(t.extra()).toEqual([])
  })

  it('does nothing on another Path', () => {
    const t = setup('Hunt', 1)
    t.act('ultimate')
    expect(t.extra()).toEqual([])
  })
})
