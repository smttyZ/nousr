import { describe, expect, it } from 'vitest'
import { CosmicLifeSciencesInstitute } from './cosmicLifeSciencesInstitute'
import { battleOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

// The number itself is Fribbels' and is checked through the real kernel (kernel/fribbels/gilgamesh.integration.test.ts).
describe('Cosmic Life Sciences Institute', () => {
  it('is the ornament set 328 under the name Fribbels uses', () => {
    expect(CosmicLifeSciencesInstitute).toMatchObject({ kind: 'set', type: 'ornament', setId: '328', name: 'Cosmic Life Sciences Institute' })
  })

  it('supplies no conditional', () => {
    const battle = battleOf([memberOf('a', scriptedKit('a', [], 360), { module: CosmicLifeSciencesInstitute, pieces: 2 })], [], recordingKernel().kernel)
    const instance = battle.member('a').equipmentInstances[1]!
    expect([instance.attackerState, instance.teammateState]).toEqual([undefined, undefined])
  })
})
