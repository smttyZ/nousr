import { describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import type { ExtraHit, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Hits that equipment adds, against the real Fribbels kernel. */

const kernel = new FribbelsKernel()
const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 5, [Stats.CD]: 10 },
}
const unit = (characterId: string, lightConeId: string, superimposition: number, lightConeConditionals: KernelUnit['lightConeConditionals']): KernelUnit =>
  ({ characterId, eidolon: 0, lightConeId, superimposition, ...(lightConeConditionals && { lightConeConditionals }) })

describe('Hidden Shadow and We Will Meet Again: our extra hit is priced as the hit Fribbels\' own switch adds', () => {
  const atk: ExtraHit = { id: 'x', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }
  it.each([
    ['20018', 'basicAtkBuff', 'BASIC', 1, 0.6], ['20018', 'basicAtkBuff', 'BASIC', 5, 1.2],
    ['21029', 'extraDmgProc', 'BASIC', 1, 0.48], ['21029', 'extraDmgProc', 'SKILL', 5, 0.96],
  ] as const)('%s, %s on %s at S%i: %f of ATK', (id, key, ability, s, multiple) => {
    const theirs = kernel.actionDamage({ attacker: unit('1108', id, s, { [key]: true }), teammates: [], build })
    const without = kernel.actionDamage({ attacker: unit('1108', id, s, { [key]: false }), teammates: [], build })
    const ours = kernel.actionDamage({ attacker: unit('1108', id, s, { [key]: false }), teammates: [], build, extraHits: [atk] })
    expect(theirs.hits[ability]).toHaveLength(without.hits[ability]!.length + 1)
    const appended = theirs.hits[ability]!.at(-1)!
    expect(appended.scaling).toBeCloseTo(multiple, 10)
    expect(ours.hits.EXTRA![0]!.damage * multiple).toBeCloseTo(appended.damage, 6)
    expect(ours.hits[ability]).toEqual(without.hits[ability])
  })
})
