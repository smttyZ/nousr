import { describe, expect, it } from 'vitest'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { TodayIsAnotherPeacefulDay } from './todayIsAnotherPeacefulDay'

describe('Today Is Another Peaceful Day (21034)', () => {
  it('is a light cone with nothing to run: Fribbels\' switch is on by default and reads Max Energy itself', () => {
    expect(TodayIsAnotherPeacefulDay).toMatchObject({ kind: 'lightCone', id: '21034', name: 'Today Is Another Peaceful Day' })
    const member = { ...memberOf('w', scriptedKit('w')), equipment: { lightCone: TodayIsAnotherPeacefulDay, sets: [] } }
    const battle = battleOf([member], [idle('w')], recordingKernel().kernel)
    expect(battle.member('w').equipmentInstances[0]!.attackerState?.(battle.primary) ?? {}).toEqual({})
  })
})
