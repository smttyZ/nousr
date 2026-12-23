import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { HiddenShadow } from './hiddenShadow'

const setup = (path: 'Nihility' | 'Hunt' = 'Nihility', superimposition = 1, enemyCount = 3) => {
  const t = wearing(HiddenShadow, { path, superimposition, enemyCount, mates: ['a'] })
  const extra: Array<[string, number]> = []
  t.battle.timeline.bus.on('damageDealt', (d) => {
    if (d.ability === 'EXTRA') extra.push([d.enemy, Math.round(d.damage)])
  })
  return { ...t, extra }
}

describe('Hidden Shadow (20018)', () => {
  it('one Additional DMG hit on the first Basic ATK after a Skill, and only that one', () => {
    const t = setup()
    t.act('basic')
    t.act('skill')
    expect(t.extra).toEqual([])
    t.act('basic')
    expect(t.extra).toEqual([['enemy2', 600]])
    t.act('basic')
    expect(t.extra).toHaveLength(1)
  })

  it('two Skills give one hit; a Follow-Up, an Ultimate and a teammate leave it for the Basic ATK', () => {
    const t = setup()
    t.act('skill')
    t.act('skill')
    t.act('followUp')
    t.act('ultimate')
    t.act('basic', 'a')
    t.act('skill', 'a')
    expect(t.extra).toEqual([])
    t.act('basic')
    t.act('basic')
    expect(t.extra).toHaveLength(1)
  })

  it('goes to the enemy the Basic ATK was aimed at, not to its neighbours; 120% at S5', () => {
    const t = setup('Nihility', 5)
    t.act('skill')
    t.act('basic', 'w', [{ shape: 'blast', target: 'enemy1', scaling: 1, adjacent: 0.5, hit: 0 }])
    expect(t.extra).toEqual([['enemy1', 1200]])
  })

  it('only a Skill readies it', () => {
    const t = setup()
    t.act('ultimate')
    t.act('followUp')
    t.act('basic')
    expect(t.extra).toEqual([])
  })

  it('follows the wearer\'s own attack when a teammate also hits during the Basic ATK', () => {
    const t = setup()
    t.act('skill')
    t.battle.performAction('w', 'basic', 'basic', () => {
      t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', target: 'enemy3', scaling: 1, hit: 0 }] })
      t.battle.attack({ attacker: 'w', ability: 'BASIC', parts: [{ shape: 'single', target: 'enemy1', scaling: 1, hit: 0 }] })
    })
    expect(t.extra).toEqual([['enemy1', 600]])
  })

  it('keeps Fribbels\' own copy of the hit off', () => {
    expect(setup().switches()).toEqual({ basicAtkBuff: false })
  })

  it('does nothing on another Path', () => {
    const t = setup('Hunt')
    t.act('skill')
    t.act('basic')
    expect(t.extra).toEqual([])
    expect(t.state()).toEqual({})
  })
})
