import { describe, expect, it } from 'vitest'
import { loadEnemyProfile } from '../enemy/profile'
import { CHARRING, LongRoadLeadsHome } from './longRoadLeadsHome'
import { battleOf, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const generic = loadEnemyProfile('generic-moc')

function setup() {
  const wearer = memberOf('w', scriptedKit('w'))
  const battle = battleOf(
    [{ ...wearer, equipment: { lightCone: LongRoadLeadsHome, sets: [] } }, memberOf('a', scriptedKit('a'))],
    [],
    recordingKernel().kernel,
    { enemyCount: 2, profile: generic },
  )
  const [first, second] = battle.enemies.ids as [string, string]
  const broke = (enemy = first) => battle.timeline.bus.emit('weaknessBroken', { enemy, attacker: 'a', element: 'Fire', at: 0, cycle: 1 })
  const cone = instanceOf(battle, 'w', 0)
  const teammate = (enemy = first) => cone.teammateState!(battle.member('a'), enemy).lightConeConditionals!.breakVulnerabilityStacks
  const own = (enemy = first) => cone.attackerState!(enemy).lightConeConditionals!.breakVulnerabilityStacks
  const charring = (enemy = first) => battle.timeline.modifiers.get(enemy, `${CHARRING}:w`)
  let serial = 0
  const turn = (enemy: string, phase: 'turnStart' | 'turnEnd') => {
    serial += 1
    battle.timeline.modifiers.tick({ unit: enemy, serial, index: serial, at: 0, cycle: 1 }, phase)
  }
  return { battle, first, second, broke, teammate, own, charring, turn }
}

describe('Long Road Leads Home', () => {
  it('has no stacks before a break, and supplies 0 rather than leaving Fribbels its default of 2', () => {
    const t = setup()
    expect([t.teammate(), t.own()]).toEqual([0, 0])
  })

  it('puts one stack on the broken enemy only, 2 at most, for the wearer and the team', () => {
    const t = setup()
    t.broke()
    expect([t.teammate(), t.own()]).toEqual([1, 1])
    expect(t.teammate(t.second)).toBe(0)
    expect(t.charring()).toMatchObject({ debuff: true, turnsLeft: 2 })
    t.broke()
    t.broke()
    expect([t.teammate(), t.own()]).toEqual([2, 2])
  })

  it('lasts 2 turns of the enemy counted at their end, renewed by a new break, lost together', () => {
    const t = setup()
    t.broke()
    t.turn(t.first, 'turnStart')
    t.turn(t.first, 'turnEnd')
    expect(t.charring()!.turnsLeft).toBe(1)
    t.broke()
    expect(t.charring()).toMatchObject({ stacks: 2, turnsLeft: 2 })
    t.turn(t.first, 'turnEnd')
    expect(t.teammate()).toBe(2)
    t.turn(t.first, 'turnEnd')
    expect(t.teammate()).toBe(0)
  })

  it('inflicts nothing once the wearer is downed', () => {
    const t = setup()
    t.battle.party.takeDamage('w', 1e12, t.first)
    t.broke()
    expect(t.charring()).toBeUndefined()
  })
})
