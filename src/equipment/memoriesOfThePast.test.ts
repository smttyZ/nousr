import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { MemoriesOfThePast } from './memoriesOfThePast'
import { battleOf, idle, memberOf, noCone, recordingKernel, scriptedKit } from './setTestKit'

const build = (superimposition = 1, energyRegen = 0) => {
  const wearer = memberOf('w', scriptedKit('w', [], 200), undefined, { energyRegen })
  wearer.kernel.unit.superimposition = superimposition
  wearer.equipment = { lightCone: MemoriesOfThePast, sets: [] }
  const other = memberOf('o', scriptedKit('o'))
  other.equipment = { lightCone: noCone, sets: [] }
  const battle = battleOf([wearer, other], [idle('w'), idle('o')], recordingKernel().kernel, { start: { energy: 0, skillPoints: 3, techniques: false } })
  return battle
}

const energy = (battle: Battle) => battle.party.get('w').energy
const attack = (battle: Battle, who = 'w') => battle.member(who).instance.actions.basic!.use()
const endTurn = (battle: Battle, unit: string) => battle.timeline.bus.emit('turnEnd', { unit, serial: 1, index: 1, at: 0, cycle: 1 })

describe('Memories of the Past (21004)', () => {
  it('gives 4 to 8 energy by superimposition on an attack', () => {
    for (const [s, gain] of [[1, 4], [2, 5], [3, 6], [4, 7], [5, 8]] as const) {
      const battle = build(s)
      attack(battle)
      expect(energy(battle)).toBe(gain)
    }
  })

  it('once per turn: again only after any turn ends', () => {
    const battle = build()
    attack(battle)
    attack(battle)
    expect(energy(battle)).toBe(4)
    endTurn(battle, 'o')
    attack(battle)
    expect(energy(battle)).toBe(8)
  })

  it('is scaled by Energy Regeneration Rate; a teammate\'s attack and a support action give nothing', () => {
    const battle = build(1, 0.5)
    attack(battle, 'o')
    battle.performAction('w', 'buff', 'skill', () => {})
    expect(energy(battle)).toBe(0)
    battle.performAction('w', 'trigger', 'trigger', () => battle.attack({ attacker: 'w', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }))
    expect(energy(battle)).toBe(0)
    attack(battle)
    expect(energy(battle)).toBeCloseTo(6, 9)
  })
})
