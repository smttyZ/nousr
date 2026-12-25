import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { WeWillMeetAgain } from './weWillMeetAgain'

const setup = (path: 'Nihility' | 'Hunt' = 'Nihility', superimposition = 1, enemyCount = 3) => {
  const t = wearing(WeWillMeetAgain, { path, superimposition, enemyCount, mates: ['a'] })
  const extra: Array<[string, number]> = []
  t.battle.timeline.bus.on('damageDealt', (d) => {
    if (d.ability === 'EXTRA') extra.push([d.enemy, Math.round(d.damage)])
  })
  return { ...t, extra }
}

describe('We Will Meet Again (21029)', () => {
  it('one hit after a Basic ATK and after a Skill, none after an Ultimate, a Follow-Up or a teammate', () => {
    const t = setup()
    t.act('basic')
    expect(t.extra).toEqual([['enemy2', 480]])
    t.act('skill')
    expect(t.extra).toHaveLength(2)
    t.act('ultimate')
    t.act('followUp')
    t.act('basic', 'a')
    expect(t.extra).toHaveLength(2)
  })

  it('one hit in all over the enemies attacked, a share each; 96% at S5', () => {
    const t = setup('Nihility', 5)
    t.act('skill', 'w', [{ shape: 'aoe', scaling: 1, hit: 0 }])
    expect(t.extra).toEqual([['enemy1', 320], ['enemy2', 320], ['enemy3', 320]])
  })

  it('still one hit in all when who was attacked is random', () => {
    const t = setup('Nihility', 5)
    t.act('skill', 'w', [{ shape: 'bounce', scaling: 1, hits: 2, hit: 0 }])
    expect(t.extra).toEqual([['enemy1', 320], ['enemy2', 320], ['enemy3', 320]])
  })

  it('nothing after a Skill that attacks nobody', () => {
    const t = setup()
    t.battle.performAction('w', 'skill', 'skill', () => {})
    expect(t.extra).toEqual([])
  })

  it('keeps Fribbels\' own copy of the hit off, and does nothing on another Path', () => {
    expect(setup().switches()).toEqual({ extraDmgProc: false })
    const t = setup('Hunt')
    t.act('basic')
    expect(t.extra).toEqual([])
  })
})
