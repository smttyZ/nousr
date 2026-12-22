import { describe, expect, it } from 'vitest'
import { CruisingInTheStellarSea } from './cruisingInTheStellarSea'
import type { MemberSetup } from '../battle/battle'
import { battleOf, byAttacker, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const wearerOf = (): MemberSetup => ({
  ...memberOf('w', scriptedKit('w')),
  equipment: { lightCone: CruisingInTheStellarSea, sets: [] },
})

describe('Cruising in the Stellar Sea (24001)', () => {
  it('turns on the extra CRIT Rate at 50% enemy HP or less, and always turns off the defeat buff', () => {
    const { kernel, requests } = recordingKernel()
    const battle = battleOf([wearerOf()], [idle('w')], kernel)
    const enemy = battle.primary
    const state = () => battle.member('w').equipmentInstances[0]!.attackerState!(enemy).lightConeConditionals
    expect(state()).toEqual({ enemyHp50CrBoost: false, enemyDefeatedAtkBuff: false })
    const { max } = battle.enemyHp(enemy)
    battle.dealFlatDamage({ attacker: 'w', enemy, amount: max / 2 - 1, kind: 'TRUE', label: 'x' })
    expect(state()).toEqual({ enemyHp50CrBoost: false, enemyDefeatedAtkBuff: false })
    battle.dealFlatDamage({ attacker: 'w', enemy, amount: 1, kind: 'TRUE', label: 'x' })
    expect(battle.enemyHp(enemy).current).toBe(max / 2)
    expect(state()).toEqual({ enemyHp50CrBoost: true, enemyDefeatedAtkBuff: false })
    battle.member('w').instance.actions.basic!.use()
    expect(byAttacker(requests, 'w').at(-1)!.attacker.lightConeConditionals).toEqual({ enemyHp50CrBoost: true, enemyDefeatedAtkBuff: false })
  })

  it('is the 24001 light cone', () => {
    expect([CruisingInTheStellarSea.kind, CruisingInTheStellarSea.id, CruisingInTheStellarSea.name]).toEqual(['lightCone', '24001', 'Cruising in the Stellar Sea'])
  })
})
