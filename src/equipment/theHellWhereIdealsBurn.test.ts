import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { TheHellWhereIdealsBurn } from './theHellWhereIdealsBurn'
import { battleOf, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup(raise: number) {
  const { kernel } = recordingKernel()
  const wearer = scriptedKit('w', [])
  const kit = {
    ...wearer,
    create: (battle: Battle, self: Parameters<typeof wearer.create>[1]) => {
      if (raise > 0) battle.raiseMaxSkillPoints('test', raise)
      return wearer.create(battle, self)
    },
  }
  const member = { ...memberOf('w', kit), equipment: { lightCone: TheHellWhereIdealsBurn, sets: [] } }
  const battle = battleOf([member, memberOf('o', scriptedKit('o'))], [], kernel)
  const state = () => instanceOf(battle, 'w', 0).attackerState!('enemy1').lightConeConditionals!
  const use = (who: string, what: 'basic' | 'skill' | 'ultimate') => battle.member(who).instance.actions[what]!.use()
  return { battle, state, use }
}

describe('The Hell Where Ideals Burn', () => {
  it('ATK for a Skill Point limit of 6 or higher, not for 5', () => {
    expect(setup(0).state().spAtkBuff).toBe(false)
    expect(setup(1).state().spAtkBuff).toBe(true)
    expect(setup(2).state().spAtkBuff).toBe(true)
  })

  it('reads the limit on entering combat: a later change does not move it', () => {
    const t = setup(1)
    expect(t.state().spAtkBuff).toBe(true)
    t.battle.raiseMaxSkillPoints('test', 0)
    expect(t.state().spAtkBuff).toBe(true)
  })

  it('one stack after each Skill of the wearer, none for the Skill itself, up to 4', () => {
    const t = setup(1)
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.state().atkBuffStacks))
    for (let i = 0; i < 6; i++) t.use('w', 'skill')
    expect(seen).toEqual([0, 1, 2, 3, 4, 4])
  })

  it('neither the wearer\'s other actions nor a teammate\'s Skill add one', () => {
    const t = setup(1)
    t.use('w', 'basic')
    t.use('w', 'ultimate')
    t.use('o', 'skill')
    expect(t.state().atkBuffStacks).toBe(0)
  })
})
