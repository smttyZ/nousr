import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { MushyShroomysAdventures, SPORES } from './mushyShroomysAdventures'

function setup() {
  const t = wearing(MushyShroomysAdventures, { path: 'Elation', enemyCount: 3, mates: ['a'] })
  const skill = (actor = 'w', during: () => void = () => {}) => t.battle.performAction(actor, 'elation_skill', 'elationSkill', during)
  const on = (enemy = 'enemy1') => t.state(enemy).lightConeConditionals!.elationVulnerability
  const team = (enemy = 'enemy1') => t.teammateState('a', enemy).lightConeConditionals!.elationVulnerability
  return { ...t, skill, on, team }
}

describe('Mushy Shroomy\'s Adventures (21064)', () => {
  it('a debuff on every enemy from the start of the wearer\'s Elation Skill, for both', () => {
    const t = setup()
    expect([t.on(), t.team()]).toEqual([false, false])
    t.act('ultimate')
    t.skill('a')
    expect(t.on()).toBe(false)
    let during: unknown
    t.skill('w', () => (during = t.on()))
    expect(during).toBe(true)
    for (const enemy of t.battle.enemies.ids) expect([t.on(enemy), t.team(enemy)]).toEqual([true, true])
    expect(t.battle.timeline.modifiers.get('enemy3', SPORES)?.debuff).toBe(true)
  })

  it('2 enemy turns counted at turn end, restarted by another skill', () => {
    const t = setup()
    t.skill()
    t.endTurn('enemy1')
    t.startTurn('enemy1')
    expect(t.on()).toBe(true)
    t.skill()
    t.endTurn('enemy1')
    expect(t.on()).toBe(true)
    t.endTurn('enemy1')
    expect(t.on()).toBe(false)
  })
})
