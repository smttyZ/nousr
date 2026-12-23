import { describe, expect, it } from 'vitest'
import type { ActionKind } from '../kits/kit'
import { battleOf, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { TheMolesWelcomeYou } from './theMolesWelcomeYou'

function setup() {
  const { kernel } = recordingKernel()
  const wearer = memberOf('w', scriptedKit('w'))
  wearer.equipment = { lightCone: TheMolesWelcomeYou, sets: [] }
  const battle = battleOf([wearer, memberOf('f', scriptedKit('f'))], [], kernel)
  const stacks = () => instanceOf(battle, 'w', 0).attackerState!(battle.primary).lightConeConditionals!.atkBuffStacks
  /** Stacks seen by each hit as it is dealt. */
  const atHit: unknown[] = []
  battle.timeline.bus.on('damageDealt', (d) => d.attacker === 'w' && atHit.push(stacks()))
  const act = (kind: ActionKind | 'followUp', actor = 'w', attack = true) =>
    battle.performAction(actor, kind, kind, () => {
      if (attack) battle.attack({ attacker: actor, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    })
  return { battle, stacks, atHit, act }
}

describe('The Moles Welcome You', () => {
  it('is light cone 21005', () => {
    expect(TheMolesWelcomeYou).toMatchObject({ kind: 'lightCone', id: '21005', name: 'The Moles Welcome You' })
  })

  it('one stack after each Basic ATK, Skill and Ultimate, at most 3; an attack does not have its own', () => {
    const t = setup()
    expect(t.stacks()).toBe(0)
    t.act('basic')
    expect(t.stacks()).toBe(1)
    t.act('skill')
    expect(t.stacks()).toBe(2)
    t.act('ultimate')
    expect(t.stacks()).toBe(3)
    t.act('basic')
    expect(t.stacks()).toBe(3)
    expect(t.atHit).toEqual([0, 1, 2, 3])
  })

  it('none for a Follow-Up ATK (the text), even with a stack already', () => {
    const t = setup()
    t.act('followUp')
    expect(t.stacks()).toBe(0)
    t.act('basic')
    t.act('followUp')
    expect(t.stacks()).toBe(1)
  })

  it('none for an action that hits no enemy, or for a teammate\'s', () => {
    const t = setup()
    t.act('skill', 'w', false)
    t.act('basic', 'f')
    expect(t.stacks()).toBe(0)
  })

  it('the stacks have no duration', () => {
    const t = setup()
    t.act('basic')
    for (let serial = 1; serial <= 5; serial++) {
      const turn = { unit: 'w', serial, index: serial, at: 0, cycle: 1 }
      t.battle.timeline.modifiers.tick(turn, 'turnStart')
      t.battle.timeline.modifiers.tick(turn, 'turnEnd')
    }
    expect(t.stacks()).toBe(1)
  })
})
