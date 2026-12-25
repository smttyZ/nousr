import { beforeAll, describe, expect, it } from 'vitest'
import { Sets } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import { FleetOfTheAgeless } from '../../equipment/fleetOfTheAgeless'
import { NightOfFright } from '../../equipment/nightOfFright'
import { PasserbyOfWanderingCloud } from '../../equipment/passerbyOfWanderingCloud'
import { PostOpConversation } from '../../equipment/postOpConversation'
import { fribbelsHealBase, Huohuo } from '../../kits/huohuo'
import { Natasha } from '../../kits/natasha'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const standard = (id: string, version: number) => {
  const file = loadStandardBuild(id, version)
  return resolveStandardBuild(file, { spd: (b) => kernel.basicStats({ characterId: version ? `${id}b${version}` : id, lightConeId: '21018', eidolon: 0, superimposition: 1 }, b).SPD })
}

const off = { ultBuff: false, skillBuff: false, e6DmgBuff: false }
const huo = (conditionals: Record<string, number | boolean> = {}, eidolon = 0, atkBuffStacks = 0): KernelUnit => ({
  characterId: '1217b1', lightConeId: '23017', eidolon, superimposition: 1,
  characterConditionals: { ...off, ...conditionals },
  lightConeConditionals: { atkBuffStacks },
})
const price = (attacker: KernelUnit, extra: Partial<DamageRequest> = {}) =>
  kernel.actionDamage({ attacker, teammates: [], build: standard('1217', 1).build, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }, ...extra })

describe('Huohuo (1217b1) in the Fribbels kernel', () => {
  it('gives the Basic ATK multiple and the two heals the kit reads its multiplier from', () => {
    for (const eidolon of [0, 3, 5]) {
      const result = price(huo({}, eidolon))
      expect(result.hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(eidolon >= 5 ? 0.55 : 0.5, 9)])
      for (const ability of ['SKILL_HEAL', 'TALENT_HEAL'] as const) {
        const hit = result.hits[ability]![0]!
        const base = fribbelsHealBase(eidolon)[ability]
        expect(hit.output).toBe('HEAL')
        expect(hit.damage).toBeCloseTo((base.pct * result.stats.HP + base.flat) * (1 + result.stats.OHB), 3)
      }
    }
  })

  it('E1 gives her 20% Outgoing Healing and 12% of base SPD while she holds Divine Provision', () => {
    const on = price(huo({ skillBuff: true }, 1)).stats
    const no = price(huo({}, 1)).stats
    expect(on.OHB - no.OHB).toBeCloseTo(0.2, 9)
    expect(on.SPD - no.SPD).toBeCloseTo(0.12 * kernel.basicStats(huo({}, 1), standard('1217', 1).build).baseSPD, 6)
  })

  it('the Ultimate gives a teammate 40% ATK (43.2% at E3), 24% more at 160 Max Energy, and E6 50% DMG', () => {
    const natasha: KernelUnit = { characterId: '1105', lightConeId: '21000', eidolon: 0, superimposition: 1 }
    const yunli: KernelUnit = { characterId: '1221', lightConeId: '21018', eidolon: 0, superimposition: 1 }
    const atk = (attacker: KernelUnit, ultBuff: boolean, eidolon = 0) => price(attacker, { teammates: [huo({ ultBuff }, eidolon)] }).stats.ATK
    const plain = atk(natasha, true) - atk(natasha, false)
    expect(atk(natasha, true, 3) - atk(natasha, false, 3)).toBeCloseTo(plain * 1.08, 4)
    // The same buff on a 240 energy teammate is 64% of its base ATK against 40%.
    const ofBase = (unit: KernelUnit, delta: number) => delta / (price({ ...unit }, { injectedBuffs: [{ stat: 'ATK_PERCENT', value: 1, target: 'self', label: 'x' }] }).stats.ATK - price(unit).stats.ATK)
    expect(ofBase(natasha, plain)).toBeCloseTo(0.4, 6)
    expect(ofBase(yunli, atk(yunli, true) - atk(yunli, false))).toBeCloseTo(0.64, 6)
    const dmg = (e6DmgBuff: boolean) => price(natasha, { teammates: [huo({ e6DmgBuff }, 6)] }).hits.BASIC![0]!.damage
    expect(dmg(true)).toBeGreaterThan(dmg(false))
  })

  it('Night of Fright: Energy Regeneration Rate is in the basic stats, and each stack is 2.4% ATK for its holder', () => {
    const { build } = standard('1217', 1)
    expect(kernel.basicStats(huo(), build).ERR - kernel.basicStats({ ...huo(), lightConeId: '21018', lightConeConditionals: {} }, build).ERR).toBeCloseTo(0.12, 6)
    const natasha: KernelUnit = { characterId: '1105', lightConeId: '21000', eidolon: 0, superimposition: 1 }
    const atk = (stacks: number) => price(natasha, { teammates: [huo({}, 0, stacks)] }).stats.ATK
    const unit = price(natasha, { injectedBuffs: [{ stat: 'ATK_PERCENT', value: 1, target: 'self', label: 'x' }] }).stats.ATK - price(natasha).stats.ATK
    expect((atk(5) - atk(0)) / unit).toBeCloseTo(0.12, 6)
    expect((price(huo({}, 0, 2)).stats.ATK - price(huo()).stats.ATK) / (atk(2) - atk(0))).toBeGreaterThan(0)
  })
})

describe('her draft standard build', () => {
  it('loads, reaches its SPD target and has its equipment', () => {
    const { build, report } = standard('1217', 1)
    expect(report.spd?.missedBy).toBeUndefined()
    expect(kernel.basicStats(huo(), build).SPD).toBeGreaterThanOrEqual(133.34)
    const equipment = resolveEquipment(huo(), build, createRegistry([NightOfFright, PasserbyOfWanderingCloud, FleetOfTheAgeless]))
    expect(equipment.sets.map((s) => [s.module.name, s.pieces])).toEqual([[Sets.PasserbyOfWanderingCloud, 4], [Sets.FleetOfTheAgeless, 2]])
  })
})

describe('a battle with Huohuo and Natasha on the real kernel', () => {
  it('runs at E0 and E6 against 1, 3 and 5 enemies: both heal, the light cone stacks, Divine Provision is gained', () => {
    for (const [eidolon, enemyCount] of [[0, 1], [0, 3], [0, 5], [6, 1], [6, 3], [6, 5]] as const) {
      const member = (key: 'huo' | 'nat'): MemberSetup => {
        const [id, version, lightConeId] = key === 'huo' ? ['1217', 1, '23017'] as const : ['1105', 0, '21000'] as const
        const { build } = standard(id, version)
        const kernelUnit: KernelUnit = { characterId: version ? `${id}b${version}` : id, lightConeId, eidolon, superimposition: 1 }
        const stats = kernel.basicStats(kernelUnit, build)
        return {
          key,
          kit: key === 'huo' ? Huohuo : Natasha,
          eidolon,
          affinitiveEidolon: false,
          stats: { maxHp: stats.HP, def: stats.DEF, baseSpd: stats.baseSPD, spdFlat: stats.SPD - stats.baseSPD, energyRegen: stats.ERR },
          kernel: { unit: kernelUnit, build },
          equipment: {
            lightCone: key === 'huo' ? NightOfFright : PostOpConversation,
            sets: [{ module: PasserbyOfWanderingCloud, pieces: 4 }, { module: FleetOfTheAgeless, pieces: 2 }],
          },
        }
      }
      const battle = new Battle({
        members: [member('huo'), member('nat')],
        policy: [
          { unit: 'huo', use: 'ultimate', when: [] },
          { unit: 'huo', use: 'skill', target: 'nat', when: [{ what: 'team.skill_points', min: 4 }] },
          { unit: 'huo', use: 'basic', when: [] },
          { unit: 'nat', use: 'ultimate', when: [] },
          { unit: 'nat', use: 'skill', target: 'huo', when: [{ what: 'team.skill_points', min: 4 }] },
          { unit: 'nat', use: 'basic', when: [] },
        ],
        profile,
        enemyCount,
        weaknesses: 'all',
        cycles: 8,
        start: { energy: 1, skillPoints: 3, techniques: true },
        kernel,
      })
      const healers = new Set<string>()
      let stacked = false
      const used = new Set<string>()
      battle.timeline.bus.on('actionUsed', (a) => used.add(`${a.actor}:${a.kind}`))
      battle.timeline.bus.on('healed', (h) => healers.add(h.source))
      battle.timeline.bus.on('modifierApplied', ({ modifier }) => { stacked ||= modifier.id === 'lightcone.23017.atk.huo' })
      const result = battle.run()
      expect([...healers].sort()).toEqual(['huo', 'nat'])
      expect(stacked).toBe(true)
      // Both Skills and Ultimates ran, and someone had to Basic ATK to pay for them.
      for (const action of ['huo:skill', 'huo:ultimate', 'nat:skill', 'nat:ultimate']) expect(used).toContain(action)
      expect(result.totalDamage).toBeGreaterThan(0)
    }
  })
})
