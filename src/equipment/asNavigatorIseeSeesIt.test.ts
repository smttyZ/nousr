import { describe, expect, it } from 'vitest'
import { HimekoNova } from '../kits/himekoNova'
import { AsNavigatorIseeSeesIt } from './asNavigatorIseeSeesIt'
import type { SetPieces } from './equipment'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'

const NAME = 'As Navigator Isee Sees It'
const hit = [{ damage: 1000, scaling: 1 }]

function setup(pieces: SetPieces = 4) {
  const priced: unknown[] = []
  const kernel: DamageKernel = {
    actionDamage: (request) => {
      if (request.setConditionals) priced.push(request.setConditionals[NAME])
      return fakeResult({ BASIC: hit, ULT: hit, UNIQUE: hit, BREAK: [{ damage: 0 }] })
    },
  }
  const battle = battleOf(
    [memberOf('1510', HimekoNova, { module: AsNavigatorIseeSeesIt, pieces }), memberOf('a', scriptedKit('a'))],
    [idle('1510'), idle('a')],
    kernel,
  )
  const stacks = () => instanceOf(battle, '1510').attackerState!('enemy1' as never)!.setConditionals![NAME]
  const use = (name: string) => battle.member('1510').instance.actions[name]!.use()
  const turnStart = (unit: string) => battle.timeline.bus.emit('turnStart', { unit, serial: 1, index: 1, at: 0, cycle: 1 })
  return { battle, priced, stacks, use, turnStart }
}

describe('As Navigator Isee Sees It (131)', () => {
  it('under 4 pieces gives no stacks', () => {
    const t = setup(2)
    t.use('skill')
    expect(t.stacks()).toBe(0)
  })

  it('starts at 1, +1 per Skill up to 3, -1 at the wearer turn start and after its Ultimate', () => {
    const t = setup()
    expect(t.stacks()).toBe(1)
    t.turnStart('a')
    expect(t.stacks()).toBe(1)
    t.turnStart('1510')
    expect(t.stacks()).toBe(0)
    t.turnStart('1510')
    expect(t.stacks()).toBe(0)
    t.battle.gainSkillPoints(5)
    for (let i = 0; i < 4; i++) t.use('skill')
    expect(t.stacks()).toBe(3)
    t.battle.party.setEnergy('1510', 150)
    t.use('ultimate')
    // The Ultimate itself is priced with all 3, then one is removed.
    expect(t.priced.at(-1)).toBe(3)
    expect(t.stacks()).toBe(2)
  })

  it('the Assist Skill counts as a Skill and is priced with its own stack', () => {
    const t = setup()
    t.use('assist')
    expect(t.priced.at(-1)).toBe(2)
    expect(t.stacks()).toBe(2)
    t.use('basic')
    expect(t.stacks()).toBe(2)
    expect(t.priced.at(-1)).toBe(2)
  })

  it('works on any wearer, and a teammate\'s Skill gives it nothing', () => {
    const battle = battleOf([memberOf('a', scriptedKit('a'), { module: AsNavigatorIseeSeesIt, pieces: 4 }), memberOf('b', scriptedKit('b'))], [idle('a'), idle('b')], recordingKernel().kernel)
    const during: unknown[] = []
    const read = () => during.push(instanceOf(battle, 'a').attackerState!('enemy1' as never)!.setConditionals![NAME])
    battle.performAction('b', 'skill', 'skill', read)
    battle.performAction('a', 'skill', 'skill', read)
    expect(during).toEqual([1, 2])
  })
})
