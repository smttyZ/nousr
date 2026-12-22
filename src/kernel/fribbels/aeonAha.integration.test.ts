import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { lightConeWithoutBehaviour, setWithoutBehaviour } from '../../equipment/equipment'
import { EverGloriousMagicalGirl } from '../../equipment/everGloriousMagicalGirl'
import { GodsMomentOfJoy } from '../../equipment/godsMomentOfJoy'
import { UponTheFirstEchoOfAha } from '../../equipment/uponTheFirstEchoOfAha'
import { AEON_AHA_TRUE, AeonAha } from '../../kits/aeonAha'
import { Tribbie } from '../../kits/tribbie'
import { YaoGuang } from '../../kits/yaoGuang'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const profile = loadEnemyProfile('generic-moc')
const build: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl, relicSet2: Sets.EverGloriousMagicalGirl, ornamentSet: Sets.GodsMomentOfJoy,
  body: Stats.CR, feet: Stats.SPD, planarSphere: Stats.HP_P, linkRope: Stats.HP_P, substatRolls: { [Stats.CR]: 8, [Stats.CD]: 12, [Stats.SPD]: 4 },
}

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const aha = (conditionals: Record<string, number | boolean> = {}, eidolon = 0): DamageRequest['attacker'] => ({
  characterId: '1511', lightConeId: '23065', eidolon, superimposition: 1, characterConditionals: conditionals,
})
const price = (attacker: DamageRequest['attacker'], extra: Partial<DamageRequest> = {}) =>
  kernel.actionDamage({ attacker, teammates: [], build, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }, ...extra })
const tribbie = { characterId: '1403', lightConeId: '21018', eidolon: 0, superimposition: 1, characterConditionals: { ultZone: false } }

describe('Aeon ★ Aha in the Fribbels kernel', () => {
  it('has the hits the kit uses, at the levels the kit states', () => {
    const e0 = price(aha({ punchlineStacks: 20, traceFuaElationDmg: false }))
    expect(Object.keys(e0.hits).sort()).toEqual(['BASIC', 'BREAK', 'ELATION_SKILL', 'SKILL', 'ULT'])
    const e6 = price(aha({ punchlineStacks: 20, traceFuaElationDmg: false }, 6))
    expect([e0.hits.BASIC![0]!.scaling, e6.hits.BASIC![0]!.scaling]).toEqual([0.5, expect.closeTo(0.55, 9)])
    expect([e0.hits.SKILL![0]!.scaling, e6.hits.SKILL![0]!.scaling]).toEqual([0.5, expect.closeTo(0.55, 9)])
    expect([e0.hits.ELATION_SKILL![0]!.scaling, e6.hits.ELATION_SKILL![0]!.scaling]).toEqual([expect.closeTo(0.6, 9), expect.closeTo(0.66, 9)])
  })

  it('traceFuaElationDmg off removes the 20% Fribbels adds to the Follow-Up ATKs own hit', () => {
    const on = price(aha({ traceFuaElationDmg: true, certifiedBangerStacks: 60 }))
    const off = price(aha({ traceFuaElationDmg: false, certifiedBangerStacks: 60 }))
    expect(on.hits.SKILL![0]!.scaling! - off.hits.SKILL![0]!.scaling!).toBeCloseTo(0.2, 9)
  })

  it('the injected TRUE_DMG cancels the fixed True DMG share of the Elation Skill, at 20% and 25%', () => {
    for (const [eidolon, share] of [[0, 0.2], [4, 0.25]] as const) {
      const c = { punchlineStacks: 30, e4TeammateCertifiedBangerStacks: 0 }
      const with_ = price(aha(c, eidolon))
      const without = price(aha(c, eidolon), { injectedBuffs: [{ stat: 'TRUE_DMG', value: -share, target: 'self', abilityKind: 'ELATION_SKILL', label: 't' }] })
      expect(without.hits.ELATION_SKILL![0]!.damage / with_.hits.ELATION_SKILL![0]!.damage).toBeCloseTo(1 / (1 + share), 6)
      expect(without.hits.BASIC![0]!.damage).toBeCloseTo(with_.hits.BASIC![0]!.damage, 9)
    }
  })

  it('her teammate side: Emanator Elation, talent CRIT DMG, and no fixed True DMG on others` Elation Skills', () => {
    const yg = { characterId: '1502', lightConeId: '23054', eidolon: 0, superimposition: 1, characterConditionals: { punchlineStacks: 30 } }
    const off = { emanatorElationBuff: false, talentCdBuff: false, facesOfElation: false, elationSkillTrueDmg: false, e1Merrymake: false }
    const elation = (c: Record<string, number | boolean>) => price(yg, { teammates: [{ ...aha({ ...off, ...c }), lightConeConditionals: { teamDefPen: false } }] })
    const plain = elation({})
    expect(plain.hits.ELATION_SKILL![0]!.damage).toBeCloseTo(price(yg).hits.ELATION_SKILL![0]!.damage, 6)
    // A holder with no Elation conversion of their own, so the buff reads back as it is.
    const holder = (emanatorElationBuff: boolean) => price(tribbie, { teammates: [aha({ ...off, emanatorElationBuff })] }).stats.ELATION ?? 0
    expect(holder(true) - holder(false)).toBeCloseTo(0.2, 6)
    expect(elation({ talentCdBuff: true }).stats.CD - plain.stats.CD).toBeCloseTo(0.4, 6)
    expect(elation({ elationSkillTrueDmg: true }).hits.ELATION_SKILL![0]!.damage).toBeGreaterThan(plain.hits.ELATION_SKILL![0]!.damage)
  })

  it('prices the Emanator`s extra Elation hit for a holder of another path, with their Elation', () => {
    const extraHits = [{ id: 'aeonAha.emanator_elation', damageType: 'ELATION' as const, multiple: 0.2, punchline: 0 }]
    const low = price(tribbie, { extraHits })
    const high = price(tribbie, { extraHits, teammates: [aha({ emanatorElationBuff: true, talentCdBuff: false })] })
    expect(low.hits.EXTRA![0]!.damage).toBeGreaterThan(0)
    expect(high.hits.EXTRA![0]!.damage).toBeGreaterThan(low.hits.EXTRA![0]!.damage)
  })

  it('knows the light cone and ascension conditionals', () => {
    const basic = (teamDefPen: boolean) => price({ ...aha(), lightConeConditionals: { teamDefPen } }).hits.BASIC![0]!.damage
    expect(basic(true)).toBeGreaterThan(basic(false))
    const skill = (facesOfElation: boolean) => price(aha({ facesOfElation, punchlineStacks: 30 }, 2)).hits.ELATION_SKILL![0]!.damage
    expect(skill(true)).toBeGreaterThan(skill(false))
  })

  it('the draft standard build resolves and reaches its 150 SPD with her light cone', () => {
    const file = loadStandardBuild('1511', 0)
    const unit: KernelUnit = { characterId: '1511', eidolon: 0, lightConeId: '23065', superimposition: 1 }
    const { build: resolved, report } = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit, b).SPD })
    expect(resolved.relicSet1).toBe(Sets.EverGloriousMagicalGirl)
    expect(resolved.ornamentSet).toBe(Sets.GodsMomentOfJoy)
    expect(report.spd!.outOfCombat).toBeGreaterThanOrEqual(150)
    expect(report.spd!.missedBy).toBeUndefined()
    expect(report.distributed).toMatchObject({ 'CRIT DMG': 12, 'CRIT Rate': 10, SPD: 2 })
    const inBattle = kernel.actionDamage({ attacker: unit, teammates: [], build: resolved, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true } })
    expect(inBattle.stats.ELATION).toBeGreaterThanOrEqual(0.4)
  })

  it('runs a battle with a second Elation character, light cone and sets: every ability is priced', () => {
    const none = lightConeWithoutBehaviour({ id: '23054', name: 'x', reason: 'test' })
    const stageZero = setWithoutBehaviour({ type: 'ornament', name: Sets.GodsMomentOfJoy, reason: 'test' })
    const unit = (kit: typeof AeonAha, key: string, lightConeId: string, eidolon = 0): MemberSetup => {
      const kernelUnit = { characterId: kit.characterId, lightConeId, eidolon, superimposition: 1 }
      const stats = kernel.basicStats(kernelUnit, build)
      return {
        key,
        kit,
        eidolon,
        affinitiveEidolon: false,
        stats: { maxHp: stats.HP, def: stats.DEF, baseSpd: stats.baseSPD, spdFlat: stats.SPD - stats.baseSPD },
        kernel: { unit: kernelUnit, build },
        equipment: {
          lightCone: key === 'me' ? UponTheFirstEchoOfAha : none,
          sets: [{ module: EverGloriousMagicalGirl, pieces: 4 }, { module: key === 'me' ? GodsMomentOfJoy : stageZero, pieces: 2 }],
        },
      }
    }
    for (const eidolon of [0, 6]) {
      const battle = new Battle({
        members: [unit(AeonAha, 'me', '23065', eidolon), unit(YaoGuang, 'yg', '23054'), unit(Tribbie, 'tribbie', '21018')],
        policy: [
          { unit: 'me', use: 'ultimate', when: [] },
          { unit: 'me', use: 'skill', target: 'tribbie', when: [{ what: 'me.emanator_set', is: false }] },
          { unit: 'me', use: 'basic', when: [] },
          { unit: 'yg', use: 'ultimate', when: [] },
          { unit: 'yg', use: 'basic', when: [] },
          { unit: 'tribbie', use: 'ultimate', when: [] },
          { unit: 'tribbie', use: 'basic', when: [] },
        ],
        profile,
        enemyCount: 3,
        weaknesses: 'all',
        cycles: 5,
        start: { energy: 1, skillPoints: 4, techniques: true },
        kernel,
      })
      const result = battle.run()
      const me = result.damageByAbility.me!
      for (const ability of ['BASIC', 'SKILL', 'ULT', 'ELATION_SKILL', AEON_AHA_TRUE]) expect(me[ability], ability).toBeGreaterThan(0)
      expect(result.damageByAbility.tribbie!.EXTRA).toBeGreaterThan(0)
      expect(result.damageByAbility.yg!.ELATION_SKILL).toBeGreaterThan(0)
    }
  })
})
