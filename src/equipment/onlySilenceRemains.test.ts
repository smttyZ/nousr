import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { OnlySilenceRemains } from './onlySilenceRemains'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

describe('Only Silence Remains', () => {
  it('is the Fribbels conditional alone: no state of its own, and it says why', () => {
    expect(OnlySilenceRemains.id).toBe('21003')
    const wearer: MemberSetup = { ...memberOf('w', scriptedKit('w', [], 100)), equipment: { lightCone: OnlySilenceRemains, sets: [] } }
    const battle = battleOf([wearer], [idle('w')], recordingKernel().kernel)
    expect(instanceOf(battle, 'w', 0).attackerState?.('enemy1')?.lightConeConditionals).toBeUndefined()
  })
})
