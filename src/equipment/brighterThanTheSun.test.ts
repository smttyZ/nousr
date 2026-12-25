import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { BrighterThanTheSun, KEY } from './brighterThanTheSun'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup(options: { superimposition?: number, energyRegen?: number } = {}) {
  const wearer: MemberSetup = {
    ...memberOf('w', scriptedKit('w', [], 100), undefined, { energyRegen: options.energyRegen ?? 0, baseSpd: 100 }),
    equipment: { lightCone: BrighterThanTheSun, sets: [] },
  }
  wearer.kernel = { ...wearer.kernel, unit: { ...wearer.kernel.unit, superimposition: options.superimposition ?? 1 } }
  const ally = memberOf('a', scriptedKit('a', [], 100), undefined, { baseSpd: 100 })
  const battle = battleOf([wearer, ally], [idle('w'), idle('a')], recordingKernel().kernel, { cycles: 6 })
  const gear = instanceOf(battle, 'w', 0)
  const stacks = () => gear.attackerState!('enemy1').lightConeConditionals!.dragonsCallStacks
  const err = () => battle.party.get('w').energyRegen
  const use = (who: string, name: string) => battle.member(who).instance.actions[name]!.use()
  return { battle, stacks, err, use }
}

describe('Brighter Than the Sun', () => {
  it('a Basic ATK gives a stack, up to 2, and that same attack already has it', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.stacks()))
    for (let i = 0; i < 3; i++) t.use('w', 'basic')
    expect(seen).toEqual([1, 2, 2])
  })

  it('only the wearer\'s Basic ATK: not a Skill, an Ultimate, a follow-up or an ally\'s Basic', () => {
    const t = setup()
    t.use('w', 'skill')
    t.use('w', 'ultimate')
    t.battle.performAction('w', 'follow_up', 'followUp', () => {})
    t.use('a', 'basic')
    expect(t.stacks()).toBe(0)
  })

  it.each([[1, 0.06], [2, 0.07], [3, 0.08], [4, 0.09], [5, 0.1]])('S%i: %f Energy Regeneration Rate a stack on the party record', (superimposition, per) => {
    const t = setup({ superimposition, energyRegen: 0.05 })
    t.use('w', 'basic')
    expect(t.err()).toBeCloseTo(0.05 + per, 12)
    t.use('w', 'basic')
    t.use('w', 'basic')
    expect(t.err()).toBeCloseTo(0.05 + 2 * per, 12)
  })

  it('lasts 2 turns of the wearer, counted at turn end, not the one it is gained in', () => {
    const t = setup()
    const basic = t.battle.member('w').instance.actions.basic!
    const original = basic.use.bind(basic)
    const seen: [unknown, number][] = []
    basic.use = (target) => {
      seen.push([t.stacks(), t.err()])
      // Only the first turn attacks with a Basic ATK; the later ones are Skills, which give nothing.
      if (seen.length === 1) original(target)
      else t.use('w', 'skill')
    }
    t.battle.run()
    expect(seen.slice(0, 4).map(([s]) => s)).toEqual([0, 1, 1, 0])
    expect(seen[3]![1]).toBeCloseTo(0, 12)
    expect(t.battle.timeline.modifiers.has('w', `${KEY}:w`)).toBe(false)
  })

  it('a new stack refreshes both', () => {
    const t = setup()
    t.use('w', 'basic')
    t.use('w', 'basic')
    expect(t.battle.timeline.modifiers.get('w', `${KEY}:w`)).toMatchObject({ stacks: 2, duration: { turns: 2, tick: 'turnEnd' } })
  })
})
