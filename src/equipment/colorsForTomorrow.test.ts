import { describe, expect, it } from 'vitest'
import { ZERO_STATS } from '../kernel/testing'
import { ColorsForTomorrow, INK_SPLASH } from './colorsForTomorrow'
import { battleOf, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup(superimposition = 1) {
  const { kernel } = recordingKernel(() => ({ ...ZERO_STATS, DEF: 4000, OHB: 0.25 }))
  const wearer = memberOf('w', scriptedKit('w', [], 100), undefined, { maxHp: 10_000 })
  wearer.equipment = { lightCone: ColorsForTomorrow, sets: [] }
  wearer.kernel.unit.superimposition = superimposition
  const battle = battleOf([wearer, memberOf('a', scriptedKit('a'), undefined, { maxHp: 10_000 })], [], kernel, {
    enemyCount: 2,
    start: { energy: 0, skillPoints: 3, techniques: false },
  })
  battle.party.consumeHp('a', 5000)
  const use = (kind: 'skill' | 'elationSkill', attack = false, who = 'w') =>
    battle.performAction(who, kind, kind, () => {
      if (attack) battle.attack({ attacker: who, ability: 'SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
    })
  const marked = () => battle.enemies.ids.map((enemy) => battle.timeline.modifiers.has(enemy, INK_SPLASH))
  return { battle, use, marked }
}

describe('Colors for Tomorrow', () => {
  it('after an Elation Skill on allies: every enemy marked 3 turns, 10 fixed energy, all healed 10% DEF with OHB', () => {
    const t = setup()
    t.use('elationSkill')
    expect(t.marked()).toEqual([true, true])
    expect(t.battle.party.get('w').energy).toBe(10)
    expect(t.battle.party.get('a').hp).toBeCloseTo(5000 + 0.1 * 4000 * 1.25, 6)
    expect(t.battle.timeline.modifiers.get('enemy1', INK_SPLASH)!.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
  })

  it('scales the heal with superimposition', () => {
    const t = setup(5)
    t.use('elationSkill')
    expect(t.battle.party.get('a').hp).toBeCloseTo(5000 + 0.2 * 4000 * 1.25, 6)
  })

  it('not on a Skill, an Elation Skill that attacks, or someone else Elation Skill', () => {
    const t = setup()
    t.use('skill')
    t.use('elationSkill', true)
    t.use('elationSkill', false, 'a')
    expect(t.marked()).toEqual([false, false])
    expect(t.battle.party.get('w').energy).toBe(0)
  })

  it('tells Fribbels whether the mark is on, as wearer and as teammate', () => {
    const t = setup()
    const state = () => {
      const i = instanceOf(t.battle, 'w', 0)
      return [i.attackerState!('enemy1'), i.teammateState!(t.battle.member('a'), 'enemy1')]
    }
    expect(state()).toEqual(Array(2).fill({ lightConeConditionals: { inkSplashVulnerability: false } }))
    t.use('elationSkill')
    expect(state()).toEqual(Array(2).fill({ lightConeConditionals: { inkSplashVulnerability: true } }))
  })
})
