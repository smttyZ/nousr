import { describe, expect, it } from 'vitest'
import { SigoniaTheUnclaimedDesolation } from './sigoniaTheUnclaimedDesolation'
import { battleOf, byAttacker, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

describe('Sigonia, the Unclaimed Desolation (313)', () => {
  it('prices the wearer with 0 stacks (Fribbels would assume 4)', () => {
    const wearer = memberOf('w', scriptedKit('w'), { module: SigoniaTheUnclaimedDesolation, pieces: 2 })
    const { kernel, requests } = recordingKernel()
    const battle = battleOf([wearer], [idle('w')], kernel)
    battle.member('w').instance.actions.basic!.use()
    expect(byAttacker(requests, 'w')[0]!.setConditionals).toEqual({ 'Sigonia, the Unclaimed Desolation': 0 })
    expect([SigoniaTheUnclaimedDesolation.setId, SigoniaTheUnclaimedDesolation.name]).toEqual(['313', 'Sigonia, the Unclaimed Desolation'])
  })
})
