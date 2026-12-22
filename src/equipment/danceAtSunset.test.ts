import { describe, expect, it } from 'vitest'
import { DanceAtSunset, danceAtSunsetModifierId } from './danceAtSunset'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup() {
  const wearer = memberOf('me', scriptedKit('me', [], 100))
  wearer.equipment = { lightCone: DanceAtSunset, sets: [] }
  const battle = battleOf([wearer], [idle('me')], recordingKernel().kernel)
  const id = danceAtSunsetModifierId('me')
  const stacks = () => battle.member('me').equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals!.fuaDmgStacks
  const use = (kind: 'basic' | 'skill' | 'ultimate') => battle.member('me').instance.actions[kind]!.use()
  const tick = (serial: number) => battle.timeline.modifiers.tick({ unit: 'me', serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
  return { battle, stacks, use, tick, id }
}

describe('Dance at Sunset', () => {
  it('raises aggro to x6', () => {
    // The scripted kit is Harmony: base aggro 4.
    expect(setup().battle.party.aggro('me')).toBe(24)
  })

  it('gains a stack on each Ultimate only, at most 2', () => {
    const t = setup()
    expect(t.stacks()).toBe(0)
    t.use('basic')
    t.use('skill')
    expect(t.stacks()).toBe(0)
    t.use('ultimate')
    expect(t.stacks()).toBe(1)
    t.use('ultimate')
    t.use('ultimate')
    expect(t.stacks()).toBe(2)
  })

  it('the Ultimate itself does not have the stack', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.stacks()))
    t.use('ultimate')
    expect(seen).toEqual([0])
  })

  it('lasts 2 of the wearer\'s turn ends, refreshed by the next Ultimate', () => {
    const t = setup()
    t.use('ultimate')
    t.tick(1)
    expect(t.stacks()).toBe(1)
    t.use('ultimate')
    t.tick(2)
    expect(t.stacks()).toBe(2)
    t.tick(3)
    expect(t.stacks()).toBe(0)
    expect(t.battle.timeline.modifiers.has('me', t.id)).toBe(false)
  })
})
