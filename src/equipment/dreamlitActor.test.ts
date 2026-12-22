import { describe, expect, it } from 'vitest'
import { dreamlitCritId, dreamlitElationId, DreamlitActor } from './dreamlitActor'
import { battleOf, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup(pieces: 2 | 4 = 4) {
  const battle = battleOf(
    [
      memberOf('w', scriptedKit('w'), { module: DreamlitActor, pieces }),
      memberOf('a', scriptedKit('a')),
      memberOf('b', scriptedKit('b')),
    ],
    [],
    recordingKernel().kernel,
  )
  const { modifiers } = battle.timeline
  const buff = (target: string, id = 'buff') => modifiers.apply({ id, target, source: 'w' })
  const use = (kind: 'basic' | 'skill' | 'ultimate', targets: string[], gain = 0) =>
    battle.performAction('w', kind, kind, () => {
      if (gain > 0) battle.elation.gainCertifiedBanger('w', gain)
      for (const target of targets) buff(target, `buff.${target}`)
    })
  const banger = (points = 10) => battle.elation.gainCertifiedBanger('w', points)
  const holds = () => ['w', 'a', 'b'].map((u) => [modifiers.has(u, dreamlitElationId('w')), modifiers.has(u, dreamlitCritId('w'))])
  const wearer = () => instanceOf(battle, 'w').attackerState!('enemy1').setConditionals
  const team = (who: string) => instanceOf(battle, 'w').teammateState!(battle.member(who), 'enemy1')
  return { battle, modifiers, use, banger, holds, wearer, team }
}

describe('Dreamlit Actor', () => {
  it('with 10 Certified Banger: Elation on the one target and CRIT DMG on everyone, 3 turns', () => {
    const t = setup()
    t.banger(10)
    t.use('skill', ['a'])
    expect(t.holds()).toEqual([[false, true], [true, true], [false, true]])
    expect(t.modifiers.get('a', dreamlitElationId('w'))!.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    expect(t.modifiers.get('b', dreamlitCritId('w'))!.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    expect(t.wearer()).toEqual({ 'Dreamlit Actor': 2 })
    expect(t.team('a')).toEqual({ teamRelicSet: 'Dreamlit Actor' })
    expect(t.team('b')).toEqual({})
  })

  it('under 10, counted before the ability: Elation only, which cannot be priced for a teammate', () => {
    const t = setup()
    t.banger(9)
    t.use('ultimate', ['a'], 20)
    expect(t.holds()).toEqual([[false, false], [true, false], [false, false]])
    expect(t.wearer()).toEqual({ 'Dreamlit Actor': 0 })
    expect(() => t.team('a')).toThrow(/without its CRIT DMG/)
  })

  it('nothing for a Basic ATK, no single target, or a buff on itself', () => {
    const t = setup()
    t.banger()
    t.use('basic', ['a'])
    t.use('skill', [])
    t.use('skill', ['w'])
    t.battle.performAction('w', 'skill', 'skill', () => {
      t.modifiers.apply({ id: 'all', target: 'a', source: 'w' })
      t.modifiers.apply({ id: 'all', target: 'b', source: 'w' })
    })
    expect(t.holds()).toEqual(Array(3).fill([false, false]))
  })

  it('stops with an error when the target cannot be told', () => {
    const t = setup()
    expect(() => t.use('skill', ['a', 'b'])).toThrow(/cannot be told/)
  })

  it('2 pieces: no effect, and Fribbels select stays off', () => {
    const t = setup(2)
    t.banger()
    t.use('skill', ['a'])
    expect(t.holds()).toEqual(Array(3).fill([false, false]))
    expect(t.wearer()).toEqual({ 'Dreamlit Actor': 0 })
  })
})
