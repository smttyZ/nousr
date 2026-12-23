import { describe, expect, it } from 'vitest'
import type { Kit } from '../kits/kit'
import { NightOnTheMilkyWay } from './nightOnTheMilkyWay'
import { battleOf, idle, memberOf, profile, recordingKernel, scriptedKit } from './setTestKit'

const ID = 'lightcone.23000.break:w'

function setup(path: Kit['path'] = 'Erudition') {
  const kit = { ...scriptedKit('w'), path }
  const member = { ...memberOf('w', kit), equipment: { lightCone: NightOnTheMilkyWay, sets: [] } }
  const battle = battleOf([member], [idle('w')], recordingKernel().kernel, { profile, enemyCount: 3 })
  const instance = battle.member('w').equipmentInstances[0]!
  const conditionals = () => instance.attackerState?.(battle.primary).lightConeConditionals
  const broke = () => battle.timeline.bus.emit('weaknessBroken', { enemy: battle.primary, attacker: 'someone', element: 'Fire', at: 0, cycle: 1 })
  let serial = 0
  const info = () => ({ unit: 'w', serial: ++serial, index: serial, at: 0, cycle: 1 })
  const tick = (phase: 'turnStart' | 'turnEnd') => battle.timeline.modifiers.tick(info(), phase)
  return { battle, conditionals, broke, tick, info }
}

describe('Night on the Milky Way (23000)', () => {
  it('the per-enemy ATK is always on, the DMG buff only after a Weakness Break', () => {
    const t = setup()
    expect(t.conditionals()).toEqual({ enemyCountAtkBuff: true, enemyWeaknessBreakDmgBuff: false })
    t.broke()
    expect(t.conditionals()).toEqual({ enemyCountAtkBuff: true, enemyWeaknessBreakDmgBuff: true })
  })

  it('lasts 1 turn, counted at the end of the wearer\'s turn', () => {
    const t = setup()
    t.broke()
    t.tick('turnStart')
    expect(t.battle.timeline.modifiers.has('w', ID)).toBe(true)
    t.tick('turnEnd')
    expect(t.battle.timeline.modifiers.has('w', ID)).toBe(false)
  })

  it('a break during the wearer\'s own turn lasts through the next one', () => {
    const t = setup()
    const now = t.info()
    const clock = t.battle.timeline as unknown as { active: typeof now | undefined }
    clock.active = now
    t.broke()
    clock.active = undefined
    t.battle.timeline.modifiers.tick(now, 'turnEnd')
    expect(t.battle.timeline.modifiers.has('w', ID)).toBe(true)
    t.tick('turnEnd')
    expect(t.battle.timeline.modifiers.has('w', ID)).toBe(false)
  })

  it('does nothing for a wearer of another Path', () => {
    const t = setup('Hunt')
    t.broke()
    expect(t.conditionals()).toBeUndefined()
    expect(t.battle.timeline.modifiers.has('w', ID)).toBe(false)
  })
})
