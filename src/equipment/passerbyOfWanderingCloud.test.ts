import { describe, expect, it } from 'vitest'
import { PasserbyOfWanderingCloud } from './passerbyOfWanderingCloud'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

/** Skill Points at the start of the first turn, from 3. */
function atFirstTurn(pieces: 2 | 4, wearers = 1) {
  const keys = ['w', 'x'].slice(0, wearers)
  const battle = battleOf(
    keys.map((key) => memberOf(key, scriptedKit(key), { module: PasserbyOfWanderingCloud, pieces })),
    keys.map(idle),
    recordingKernel().kernel,
  )
  let seen: number | undefined
  battle.timeline.bus.on('turnStart', () => (seen ??= battle.skillPoints))
  battle.run()
  return seen
}

describe('Passerby of Wandering Cloud', () => {
  it('4 pieces: 1 Skill Point at the start of battle, per wearer', () => {
    expect(atFirstTurn(4)).toBe(4)
    expect(atFirstTurn(4, 2)).toBe(5)
  })

  it('2 pieces: nothing', () => {
    expect(atFirstTurn(2)).toBe(3)
  })
})
