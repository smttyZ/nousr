import { describe, expect, it } from 'vitest'
import type { LightConeModule } from './equipment'
import { FlickeringStars, RADIANT_CROWN } from './flickeringStars'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup() {
  const wearer = memberOf('w', scriptedKit('w'))
  wearer.equipment = { lightCone: FlickeringStars as LightConeModule, sets: [] }
  const battle = battleOf([wearer, memberOf('a', scriptedKit('a'))], [idle('w'), idle('a')], recordingKernel().kernel, {
    start: { energy: 0, skillPoints: 5, techniques: false },
  })
  const me = instanceOf(battle, 'w', 0)
  const has = () => battle.timeline.modifiers.has('w', `${RADIANT_CROWN}:w`)
  const bus = battle.timeline.bus
  const turn = (unit: string) => ({ unit, serial: 1, index: 1, at: 0, cycle: 1 })
  const start = (unit: string) => bus.emit('turnStart', turn(unit))
  const end = (unit: string) => bus.emit('turnEnd', turn(unit))
  /** Spends `n` points (topping up first, which is not consumption). */
  const spend = (n: number, by: string) => {
    battle.gainSkillPoints(n, undefined)
    battle.spendSkillPoints(n, by)
  }
  const own = () => me.attackerState!('enemy1' as never).lightConeConditionals!.radiantCrown
  const team = () => me.teammateState!(battle.member('a'), 'enemy1' as never).lightConeConditionals!.radiantCrown
  return { battle, has, start, end, spend, own, team }
}

describe('Flickering Stars (23061)', () => {
  it('both switches are off before it triggers', () => {
    const t = setup()
    expect([t.own(), t.team()]).toEqual([false, false])
  })

  it('4 points consumed by one character on its own turn, in pieces, not 3', () => {
    const t = setup()
    t.start('a')
    t.spend(2, 'a')
    t.spend(1, 'a')
    expect(t.has()).toBe(false)
    t.spend(1, 'a')
    expect([t.own(), t.team()]).toEqual([true, true])
  })

  it('consumption between turns or by someone not on their turn does not count', () => {
    const t = setup()
    t.spend(5, 'a')
    t.start('a')
    t.spend(5, 'w')
    expect(t.has()).toBe(false)
  })

  it('the count restarts at the end of a turn, and recovering does not count', () => {
    const t = setup()
    t.start('a')
    t.spend(3, 'a')
    t.end('a')
    t.start('a')
    t.spend(3, 'a')
    t.battle.gainSkillPoints(4, 'a')
    expect(t.has()).toBe(false)
  })

  it('once per turn; a later turn refreshes it to 3', () => {
    const t = setup()
    t.start('a')
    t.spend(4, 'a')
    const m = () => t.battle.timeline.modifiers.get('w', `${RADIANT_CROWN}:w`)!
    expect(m().duration).toMatchObject({ turns: 3, tick: 'turnEnd', clock: 'w', countApplicationTurn: false })
    m().turnsLeft = 1
    t.spend(4, 'a')
    expect(m().turnsLeft).toBe(1)
    t.end('a')
    t.start('a')
    t.spend(4, 'a')
    expect(m().turnsLeft).toBe(3)
  })

  it('a downed wearer gives nothing', () => {
    const t = setup()
    t.start('a')
    t.spend(4, 'a')
    t.battle.party.takeDamage('w', 2_000_000_000, 'enemy1')
    expect([t.own(), t.team()]).toEqual([false, false])
  })
})
