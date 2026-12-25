import { describe, expect, it } from 'vitest'
import type { Kit } from '../kits/kit'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { FLOWERS_VULNERABILITY, UntilTheFlowersBloomAgain } from './untilTheFlowersBloomAgain'
import type { MemberSetup } from '../battle/battle'

const elationKit = (key: string, path: Kit['path'] = 'Elation', maxEnergy = 480): Kit => ({ ...scriptedKit(key, [], maxEnergy), path })
const wearer = (key: string, superimposition = 1, path: Kit['path'] = 'Elation', maxEnergy = 480): MemberSetup => {
  const m = memberOf(key, elationKit(key, path, maxEnergy))
  return {
    ...m,
    kernel: { ...m.kernel, unit: { ...m.kernel.unit, superimposition } },
    equipment: { lightCone: UntilTheFlowersBloomAgain, sets: [] },
  }
}

function setup(members = [wearer('a')]) {
  const battle = battleOf(members, members.map((m) => idle(m.key)), recordingKernel().kernel, { enemyCount: 3 })
  let serial = 0
  const elationSkill = (key: string) => battle.performAction(key, 'elation_skill', 'elationSkill', () => {})
  const endTurn = (unit: string) =>
    battle.timeline.modifiers.tick({ unit, serial: ++serial + 1000, index: serial, at: 0, cycle: 0, extra: false } as never, 'turnEnd')
  const on = (enemy: string) => battle.timeline.modifiers.has(enemy, FLOWERS_VULNERABILITY)
  const state = (key: string, enemy: string) => battle.member(key).equipmentInstances[0]!.attackerState!(enemy)
  return { battle, elationSkill, endTurn, on, state }
}

describe('Until the Flowers Bloom Again', () => {
  it('adds its Energy Regeneration Rate with the Max Energy bonus, by superimposition', () => {
    for (const [s, max, rate] of [[1, 480, 0.208], [5, 480, 0.268], [1, 600, 0.208], [1, 120, 0.1], [1, 135, 0.103]] as const) {
      const t = setup([wearer('a', s, 'Elation', max)])
      expect(t.battle.party.get('a').energyRegen).toBeCloseTo(rate, 12)
    }
  })

  it('makes every enemy take more DMG after an Elation Skill, for 2 of its turns', () => {
    const t = setup()
    const [first, second] = t.battle.enemies.ids as [string, string]
    expect(t.state('a', first)).toEqual({ lightConeConditionals: { vulnerability: false } })
    t.elationSkill('a')
    expect(t.battle.enemies.ids.every(t.on)).toBe(true)
    expect(t.state('a', first)).toEqual({ lightConeConditionals: { vulnerability: true } })
    t.endTurn(first)
    expect(t.on(first)).toBe(true)
    t.endTurn(first)
    expect(t.on(first)).toBe(false)
    expect(t.on(second)).toBe(true)
  })

  it('is on the enemy before the Elation Skill deals its damage', () => {
    const t = setup()
    const enemy = t.battle.enemies.ids[0]!
    let during = false
    t.battle.performAction('a', 'elation_skill', 'elationSkill', () => { during = t.on(enemy) })
    expect(during).toBe(true)
  })

  it('does nothing on other actions, or for a wearer off its path', () => {
    const t = setup()
    t.battle.performAction('a', 'skill', 'skill', () => {})
    expect(t.on(t.battle.enemies.ids[0]!)).toBe(false)
    const off = setup([wearer('a', 1, 'Hunt')])
    off.elationSkill('a')
    expect(off.on(off.battle.enemies.ids[0]!)).toBe(false)
    expect(off.battle.party.get('a').energyRegen).toBe(0)
  })

  it('does not stack: the latest wearer supplies the one switch', () => {
    const t = setup([wearer('a'), wearer('b')])
    const enemy = t.battle.enemies.ids[0]!
    t.elationSkill('a')
    t.elationSkill('b')
    expect(t.state('a', enemy)).toEqual({ lightConeConditionals: { vulnerability: false } })
    expect(t.state('b', enemy)).toEqual({ lightConeConditionals: { vulnerability: true } })
  })
})
