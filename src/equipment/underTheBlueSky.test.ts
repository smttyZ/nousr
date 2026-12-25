import { describe, expect, it } from 'vitest'
import { battleOf, byAttacker, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { UnderTheBlueSky } from './underTheBlueSky'

describe('Under the Blue Sky', () => {
  it('is light cone 21019', () => {
    expect(UnderTheBlueSky).toMatchObject({ kind: 'lightCone', id: '21019', name: 'Under the Blue Sky' })
  })

  it('never has the CRIT Rate of a kill (enemies never die), and gives teammates nothing', () => {
    const { kernel, requests } = recordingKernel()
    const wearer = memberOf('w', scriptedKit('w'))
    wearer.equipment = { lightCone: UnderTheBlueSky, sets: [] }
    const battle = battleOf([wearer, memberOf('f', scriptedKit('f'))], [idle('w'), idle('f')], kernel)
    battle.run()
    const mine = byAttacker(requests, 'w')
    expect(mine.length).toBeGreaterThan(0)
    expect(mine.every((r) => r.attacker.lightConeConditionals?.defeatedEnemyCrBuff === false)).toBe(true)
    expect(instanceOf(battle, 'w', 0).teammateState).toBeUndefined()
    expect(byAttacker(requests, 'f').every((r) => r.teammates[0]!.lightConeConditionals === undefined)).toBe(true)
  })
})
