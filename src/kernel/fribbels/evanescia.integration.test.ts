import { beforeAll, describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { Evanescia } from '../../kits/evanescia'
import { UntilTheFlowersBloomAgain } from '../../equipment/untilTheFlowersBloomAgain'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { ConditionalValues, DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const unit: KernelUnit = { characterId: '1505', lightConeId: '23058', eidolon: 0, superimposition: 1 }
let kernel: FribbelsKernel
let build: KernelBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('1505', 0), { spd: (b) => kernel.basicStats(unit, b).SPD }).build
})

const price = (characterConditionals: ConditionalValues, extra: Partial<DamageRequest> = {}) =>
  kernel.actionDamage({
    attacker: { ...unit, characterConditionals: { ascensionUltActive: false, ...characterConditionals } },
    teammates: [],
    build,
    enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true },
    ...extra,
  })
const factor = (p: number) => 1 + (5 * p) / (p + 240)

describe('Evanescia in Fribbels', () => {
  it('has the hits the kit names', () => {
    const r = price({})
    for (const [ability, count] of [['BASIC', 1], ['SKILL', 2], ['ULT', 2], ['UNIQUE', 2], ['ELATION_SKILL', 1]] as const) {
      expect(r.hits[ability]).toHaveLength(count)
    }
  })

  it('drops the Elation hits without Certified Banger', () => {
    const r = price({ certifiedBanger: false })
    for (const ability of ['SKILL', 'ULT', 'UNIQUE']) expect(r.hits[ability]).toHaveLength(1)
  })

  it('counts at least 480 (her Max Energy) Certified Banger for the Ultimate, the live count elsewhere', () => {
    const at = (cb: number) => price({ certifiedBangerStacks: cb })
    const ult = (cb: number) => at(cb).hits.ULT![1]!.damage
    expect(ult(100)).toBeCloseTo(ult(480), 4)
    expect(ult(960) / ult(480)).toBeCloseTo(factor(960) / factor(480), 6)
    expect(at(960).hits.SKILL![1]!.damage / at(100).hits.SKILL![1]!.damage).toBeCloseTo(factor(960) / factor(100), 6)
    // Past the slider's end of 1200.
    expect(at(3000).hits.UNIQUE![1]!.damage / at(1200).hits.UNIQUE![1]!.damage).toBeCloseTo(factor(3000) / factor(1200), 6)
  })

  it('reads the Punchline for the Elation Skill only', () => {
    const skill = (p: number) => price({ punchlineStacks: p }).hits.ELATION_SKILL![0]!.damage
    expect(skill(200) / skill(0)).toBeCloseTo(factor(200), 6)
    expect(price({ punchlineStacks: 200 }).hits.SKILL![1]!.damage).toBeCloseTo(price({ punchlineStacks: 0 }).hits.SKILL![1]!.damage, 6)
  })

  it('takes Master Fox vulnerability as a switch', () => {
    const on = price({ masterFoxVuln: true }).hits.BASIC![0]!.damage
    const off = price({ masterFoxVuln: false }).hits.BASIC![0]!.damage
    expect(on).toBeGreaterThan(off)
  })

  it('gets 0.208 Energy Regeneration Rate from the light cone in combat only, which is why the module adds it', () => {
    expect(kernel.basicStats(unit, build).ERR).toBeCloseTo(0, 6)
    expect(price({}).stats.ERR).toBeCloseTo(0.208, 6)
  })

  it('has a standard build that reaches its SPD target without SPD rolls', () => {
    const { report } = resolveStandardBuild(loadStandardBuild('1505', 0), { spd: (b) => kernel.basicStats(unit, b).SPD })
    expect(report.distributed).toMatchObject({ SPD: 0, 'CRIT Rate': 12, 'CRIT DMG': 10, 'ATK%': 2 })
    expect(report.spd!.missedBy).toBeUndefined()
    expect(report.spd!.outOfCombat).toBeCloseTo(104 + 5 + 25.032 + 4.6, 3)
  })
})

describe('Evanescia in a battle with the real kernel', () => {
  const run = (eidolon: number) => {
    const u = { ...unit, eidolon }
    const basic = kernel.basicStats(u, build)
    const battle = new Battle({
      members: [{
        key: 'ev', kit: Evanescia, eidolon, affinitiveEidolon: false,
        stats: { maxHp: basic.HP * 1000, def: basic.DEF, baseSpd: basic.baseSPD, spdFlat: basic.SPD - basic.baseSPD, energyRegen: basic.ERR },
        kernel: { unit: u, build },
        equipment: { lightCone: UntilTheFlowersBloomAgain, sets: [] },
      }],
      policy: [
        { unit: 'ev', use: 'ultimate', when: [] },
        { unit: 'ev', use: 'skill', when: [] },
        { unit: 'ev', use: 'basic', when: [] },
      ],
      profile: loadEnemyProfile('generic-moc'),
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 3,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel,
    })
    return battle.run()
  }

  it('runs: Follow-Ups, Ultimates, Elation Skills, and more damage at E6', () => {
    const e0 = run(0)
    const names = e0.actions.map((a) => a.action)
    for (const action of ['skill', 'ultimate', 'master_fox', 'elation_skill']) expect(names).toContain(action)
    expect(e0.totalDamage).toBeGreaterThan(0)
    const e6 = run(6)
    expect(e6.totalDamage).toBeGreaterThan(e0.totalDamage)
  })
})
