import { describe, expect, it } from 'vitest'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { NOCTIS_MODIFIER, ToEvernightsStars } from './toEvernightsStars'

function setup(superimposition = 1) {
  const members = [memberOf('me', scriptedKit('me', [], 100)), memberOf('ally', scriptedKit('ally', [], 100))]
  members[0]!.kernel.unit.superimposition = superimposition
  members[0]!.equipment = { lightCone: ToEvernightsStars, sets: [] }
  const battle = battleOf(members, [idle('me'), idle('ally')], recordingKernel().kernel)
  battle.party.setEnergy('me', 0)
  const summon = (owner: string) => battle.addMemosprite({ id: `${owner}.pet`, owner, name: 'pet', maxHp: 100, baseAggro: 1, takeTurn: () => {} })
  summon('me')
  summon('ally')
  const module = battle.member('me').equipmentInstances[0]!
  return {
    battle,
    summon,
    noctis: () => battle.timeline.modifiers.has('me', NOCTIS_MODIFIER),
    self: () => module.attackerState!(battle.primary).lightConeConditionals,
    team: () => module.teammateState!(battle.member('ally'), battle.primary).lightConeConditionals,
  }
}

describe("To Evernight's Stars", () => {
  it('gives neither the DEF ignore nor the DMG boost before the memosprite uses an ability (both are Noctis)', () => {
    const t = setup()
    expect(t.self()).toEqual({ defPen: false, dmgBoost: false })
    expect(t.team()).toEqual({ defPen: false })
  })

  it("Noctis comes with her memosprite's ability, not another's, a character's action or a trigger, and stays", () => {
    const t = setup()
    t.battle.performAction('me', 'basic', 'basic', () => {})
    t.battle.performAction('ally.pet', 'x', 'skill', () => {})
    t.battle.performAction('me.pet', 'x', 'trigger', () => {})
    expect(t.noctis()).toBe(false)
    t.battle.performAction('me.pet', 'x', 'skill', () => {})
    expect(t.self()).toEqual({ defPen: true, dmgBoost: true })
    expect(t.team()).toEqual({ defPen: true })
    for (let i = 0; i < 20; i++) t.battle.timeline.step(() => {})
    expect(t.noctis()).toBe(true)
  })

  it("the memosprite's first ability already has Noctis", () => {
    const t = setup()
    let during: boolean | undefined
    t.battle.performAction('me.pet', 'x', 'skill', () => (during = t.noctis()))
    expect(during).toBe(true)
  })

  it('recovers 8 to 16 Energy by superimposition when her memosprite disappears', () => {
    for (const [s, energy] of [[1, 8], [5, 16]] as const) {
      const t = setup(s)
      t.battle.removeMemosprite('me.pet', 'hp')
      expect(t.battle.party.get('me').energy).toBe(energy)
    }
  })

  it("nothing for another member's memosprite or for one gone because its owner was downed", () => {
    const t = setup()
    t.battle.removeMemosprite('ally.pet', 'removed')
    t.battle.removeMemosprite('me.pet', 'ownerDowned')
    expect(t.battle.party.get('me').energy).toBe(0)
  })

  it('refuses a superimposition it has no number for', () => {
    expect(() => setup(6)).toThrow(/superimposition must be 1 to 5/)
  })
})
