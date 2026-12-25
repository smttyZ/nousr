import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { LandausChoice } from './landausChoice'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const wearerOf = (superimposition: number): MemberSetup => {
  const member = memberOf('w', scriptedKit('w'))
  return {
    ...member,
    kernel: { ...member.kernel, unit: { ...member.kernel.unit, superimposition } },
    equipment: { lightCone: LandausChoice, sets: [] },
  }
}

const run = (superimposition: number) => {
  const { kernel } = recordingKernel()
  return battleOf([wearerOf(superimposition), memberOf('o', scriptedKit('o'))], [idle('w'), idle('o')], kernel)
}

describe('Landau\'s Choice (21009)', () => {
  it('raises the wearer\'s aggro by 200% and cuts the damage taken by 16% to 24%, the wearer only', () => {
    for (const [superimposition, reduction] of [[1, 0.16], [2, 0.18], [3, 0.2], [4, 0.22], [5, 0.24]] as const) {
      const battle = run(superimposition)
      expect(battle.party.damageTakenMultiplier('w')).toBeCloseTo(1 - reduction, 12)
      expect(battle.party.damageTakenMultiplier('o')).toBe(1)
      expect(battle.party.aggro('w')).toBeCloseTo(3 * battle.party.aggro('o'), 12)
    }
  })

  it('refuses a superimposition that is not 1 to 5', () => {
    expect(() => run(6)).toThrow(/1 to 5/)
  })
})
