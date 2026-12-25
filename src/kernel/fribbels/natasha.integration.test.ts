import { beforeAll, describe, expect, it } from 'vitest'
import { Sets } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import { FleetOfTheAgeless } from '../../equipment/fleetOfTheAgeless'
import { PasserbyOfWanderingCloud } from '../../equipment/passerbyOfWanderingCloud'
import { PostOpConversation } from '../../equipment/postOpConversation'
import { natashaScalings } from '../../kits/natasha'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const nat = (eidolon = 0, lightConeId = '21000'): KernelUnit => ({ characterId: '1105', lightConeId, eidolon, superimposition: 1 })
const standard = () => resolveStandardBuild(loadStandardBuild('1105', 0), { spd: (b) => kernel.basicStats(nat(), b).SPD })
const price = (attacker: KernelUnit) =>
  kernel.actionDamage({ attacker, teammates: [], build: standard().build, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true } })

describe('Natasha (1105) in the Fribbels kernel', () => {
  it('prices the two heals from the multiples the kit divides by, with Outgoing Healing', () => {
    for (const eidolon of [0, 3, 5]) {
      const result = price(nat(eidolon, '21018'))
      const s = natashaScalings(eidolon)
      for (const [ability, part] of [['SKILL_HEAL', s.skill], ['ULT_HEAL', s.ult]] as const) {
        const hit = result.hits[ability]![0]!
        expect(hit.output).toBe('HEAL')
        expect(hit.damage).toBeCloseTo((part.pct * result.stats.HP + part.flat) * (1 + result.stats.OHB), 3)
      }
    }
  })

  it('her E6 Basic ATK adds 40% of Max HP to its ATK multiple', () => {
    // The kit rescales `scaling` against the sum of the two multiples: a hit of twice the sum deals twice the damage.
    for (const eidolon of [0, 6]) {
      const result = price(nat(eidolon))
      expect(result.hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(natashaScalings(eidolon).basic + (eidolon >= 6 ? 0.4 : 0), 9)])
    }
  })

  it('Post-Op Conversation: 8% Energy Regeneration Rate in the basic stats, 12% Outgoing Healing on the Ultimate heal only', () => {
    const { build } = standard()
    expect(kernel.basicStats(nat(), build).ERR - kernel.basicStats(nat(0, '21018'), build).ERR).toBeCloseTo(0.08, 6)
    const bare = price(nat(0, '21018'))
    const cone = price(nat())
    const ohb = 1 + bare.stats.OHB
    const perHp = (r: typeof cone, ability: 'SKILL_HEAL' | 'ULT_HEAL', part: { pct: number, flat: number }) => r.hits[ability]![0]!.damage / (part.pct * r.stats.HP + part.flat)
    const s = natashaScalings(0)
    expect(perHp(cone, 'ULT_HEAL', s.ult)).toBeCloseTo(ohb + 0.12, 6)
    expect(perHp(cone, 'SKILL_HEAL', s.skill)).toBeCloseTo(ohb, 6)
  })
})

describe('her draft standard build', () => {
  it('loads, reaches its SPD target and has its equipment', () => {
    const { build, report } = standard()
    expect(report.spd?.missedBy).toBeUndefined()
    expect(kernel.basicStats(nat(), build).SPD).toBeGreaterThanOrEqual(133.34)
    const equipment = resolveEquipment(nat(), build, createRegistry([PostOpConversation, PasserbyOfWanderingCloud, FleetOfTheAgeless]))
    expect(equipment.sets.map((s) => [s.module.name, s.pieces])).toEqual([[Sets.PasserbyOfWanderingCloud, 4], [Sets.FleetOfTheAgeless, 2]])
  })
})
