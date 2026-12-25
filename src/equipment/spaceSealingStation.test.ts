import { describe, expect, it } from 'vitest'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { SpaceSealingStation } from './spaceSealingStation'

describe('Space Sealing Station (301)', () => {
  it('is an ornament with nothing to run: Fribbels evaluates its SPD threshold', () => {
    expect(SpaceSealingStation).toMatchObject({ kind: 'set', type: 'ornament', setId: '301', name: 'Space Sealing Station' })
    const member = memberOf('w', scriptedKit('w'), { module: SpaceSealingStation, pieces: 2 })
    const battle = battleOf([member], [idle('w')], recordingKernel().kernel)
    expect(battle.member('w').equipmentInstances[1]!.attackerState?.(battle.primary) ?? {}).toEqual({})
  })
})
