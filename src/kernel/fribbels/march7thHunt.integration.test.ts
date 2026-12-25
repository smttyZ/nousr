import { beforeAll, describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { CruisingInTheStellarSea } from '../../equipment/cruisingInTheStellarSea'
import { RutilantArena } from '../../equipment/rutilantArena'
import { MusketeerOfWildWheat } from '../../equipment/index'
import { March7thHunt, march7thHuntScalings } from '../../kits/march7thHunt'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageKernel, DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * March 7th (The Hunt) through the real kernel: Fribbels' multiples are the ones the kit prices per 100%, her switches do what the
 * kit relies on, and a fight runs with her standard build.
 */

const unit = (eidolon: number): KernelUnit => ({ characterId: '1224', lightConeId: '24001', eidolon, superimposition: 5 })
const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
let build: KernelBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('1224', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
})

const enemy: NonNullable<DamageRequest['enemy']> = {
  count: 1,
  level: profile.level,
  maxToughness: profile.toughness,
  resistance: profile.res,
  elementalWeak: true,
  weaknessBroken: false,
}

const off = {
  enhancedBasic: false,
  basicAttackHits: 3,
  talentDmgBuff: false,
  selfSpdBuff: false,
  masterAdditionalDmgBuff: false,
  masterToughnessRedBuff: false,
  e6CdBuff: false,
}

const price = (eidolon: number, conditionals: Record<string, boolean | number> = {}, extra: Partial<DamageRequest> = {}) =>
  kernel.actionDamage({ attacker: { ...unit(eidolon), characterConditionals: { ...off, ...conditionals } }, teammates: [], build, enemy, ...extra })

describe('March 7th and Fribbels', () => {
  it('the standard build loads and reaches its SPD', () => {
    const { report } = resolveStandardBuild(loadStandardBuild('1224', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(report.spd!.missedBy).toBeUndefined()
    expect(report.spd!.outOfCombat).toBeGreaterThanOrEqual(134)
  })

  it('Basic ATK, Enhanced Basic ATK, Ultimate and E2 Follow-Up multiples are the kit\'s', () => {
    for (const eidolon of [0, 3, 5]) {
      const s = march7thHuntScalings(eidolon)
      const normal = price(eidolon)
      expect(normal.hits.BASIC![0]!.scaling).toBeCloseTo(s.basic, 9)
      expect(normal.hits.ULT![0]!.scaling).toBeCloseTo(s.ult, 9)
      if (eidolon >= 2) expect(normal.hits.FUA![0]!.scaling).toBeCloseTo(0.6, 9)
      expect(price(eidolon, { enhancedBasic: true }).hits.BASIC![0]!.scaling).toBeCloseTo(3 * s.enhanced, 9)
    }
  })

  it('the injected Talent DMG boost equals Fribbels\' switch on Basic ATK, and also reaches Ultimate and Follow-Up', () => {
    const s = march7thHuntScalings(2)
    const plain = price(2, { enhancedBasic: true })
    const theirs = price(2, { enhancedBasic: true, talentDmgBuff: true })
    const ours = price(2, { enhancedBasic: true }, { injectedBuffs: [{ stat: 'DMG_PERCENT', value: s.talentDmg, target: 'self', label: 'x' }] })
    expect(ours.hits.BASIC![0]!.damage).toBeCloseTo(theirs.hits.BASIC![0]!.damage, 6)
    for (const ability of ['ULT', 'FUA'] as const) {
      expect(theirs.hits[ability]![0]!.damage).toBeCloseTo(plain.hits[ability]![0]!.damage, 6)
      expect(ours.hits[ability]![0]!.damage).toBeGreaterThan(plain.hits[ability]![0]!.damage * 1.2)
    }
  })

  it('the Additional DMG is priced in the element asked for: only Imaginary gets the Imaginary DMG Boost sphere', () => {
    const extra = (element: 'Imaginary' | 'Fire') =>
      price(0, {}, { extraHits: [{ id: 'x', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1, element }] }).hits.EXTRA![0]!.damage
    expect(extra('Imaginary') / extra('Fire')).toBeGreaterThan(1.1)
  })

  it('E6: the switch raises the Basic ATK only, not the Additional DMG', () => {
    const extraHits = [{ id: 'x', damageType: 'ADDITIONAL' as const, scalingStat: 'ATK' as const, multiple: 1, element: 'Fire' as const }]
    const on = price(6, { enhancedBasic: true, e6CdBuff: true }, { extraHits })
    const without = price(6, { enhancedBasic: true }, { extraHits })
    expect(on.hits.BASIC![0]!.damage).toBeGreaterThan(without.hits.BASIC![0]!.damage)
    expect(on.hits.EXTRA![0]!.damage).toBeCloseTo(without.hits.EXTRA![0]!.damage, 6)
  })

  it('the Light Cone switch: +8% CRIT Rate at S5 only when asked, and the defeat ATK buff off', () => {
    const run = (low: boolean, defeated: boolean) =>
      price(0, {}, { attacker: { ...unit(0), characterConditionals: off, lightConeConditionals: { enemyHp50CrBoost: low, enemyDefeatedAtkBuff: defeated } } })
    const [high, low, kill] = [run(false, false), run(true, false), run(false, true)]
    expect(low.hits.BASIC![0]!.damage).toBeGreaterThan(high.hits.BASIC![0]!.damage)
    expect(kill.stats.ATK).toBeGreaterThan(high.stats.ATK)
  })

  it('a teammate Shifu gets the SPD, and with the trace also the CRIT DMG and Break Effect', () => {
    const rappa: KernelUnit = { characterId: '1317', lightConeId: '23033', eidolon: 0, superimposition: 1 }
    const run = (masterBuff: boolean, masterCdBeBuffs: boolean) =>
      kernel.actionDamage({
        attacker: { ...rappa, characterConditionals: { sealformActive: false } },
        teammates: [{ ...unit(0), characterConditionals: { masterBuff, masterCdBeBuffs } }],
        build,
        enemy,
      }).stats
    const none = run(false, false)
    const spd = run(true, false)
    const all = run(true, true)
    expect(spd.SPD).toBeGreaterThan(none.SPD)
    expect(all.CD - spd.CD).toBeCloseTo(0.6, 6)
    expect(all.BE - spd.BE).toBeCloseTo(0.36, 6)
  })
})

describe('March 7th in a fight', () => {
  function fight(eidolon: number) {
    const requests: DamageRequest[] = []
    const recording: DamageKernel = {
      actionDamage(request) {
        requests.push(structuredClone(request))
        return kernel.actionDamage(request)
      },
    }
    const march: MemberSetup = {
      key: 'march',
      kit: March7thHunt,
      eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 134 },
      kernel: { unit: unit(eidolon), build },
      equipment: {
        lightCone: CruisingInTheStellarSea,
        sets: [{ module: MusketeerOfWildWheat, pieces: 4 }, { module: RutilantArena, pieces: 2 }],
      },
    }
    // A second March as her Shifu: a Hunt ally, so the Additional DMG path runs.
    const shifu: MemberSetup = { ...march, key: 'shifu' }
    const battle = new Battle({
      members: [march, shifu],
      policy: [
        { unit: 'march', use: 'ultimate', when: [] },
        { unit: 'march', use: 'skill', target: 'shifu', when: [{ what: 'march.has_shifu', is: false }] },
        { unit: 'march', use: 'basic', when: [] },
        { unit: 'shifu', use: 'ultimate', when: [] },
        { unit: 'shifu', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 5,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel: recording,
    })
    const events: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (e) => events.push(e))
    return { battle, events, requests }
  }

  it('runs five cycles at E0 and E6: Enhanced Basic ATK, Additional DMG and, at E2, the Follow-Up', () => {
    for (const eidolon of [0, 6]) {
      const t = fight(eidolon)
      const result = t.battle.run()
      expect(result.totalDamage).toBeGreaterThan(0)
      expect(result.actions.some((a) => a.action === 'enhanced_basic')).toBe(true)
      expect(t.events.some((e) => e.attacker === 'march' && e.ability === 'EXTRA')).toBe(true)
      expect(t.events.some((e) => e.ability === 'FUA')).toBe(eidolon >= 2)
      expect(t.requests.filter((r) => r.attacker.characterId === '1224' && r.attacker.characterConditionals?.talentDmgBuff !== false)).toEqual([])
    }
  })

  it('an Enhanced Basic ATK deals the kernel\'s price per 100% times the expected hits', () => {
    const t = fight(0)
    const actions = t.battle.member('march').instance.actions
    const quantity = t.battle.member('march').instance.quantities!
    actions.skill!.use('shifu')
    for (let i = 0; i < 7; i++) t.battle.member('shifu').instance.actions.basic!.use('enemy1')
    expect(quantity.enhanced!()).toBe(true)
    t.events.length = 0
    t.requests.length = 0
    actions.basic!.use('enemy1')
    const hit = t.events.find((e) => e.attacker === 'march' && e.ability === 'BASIC')!
    const request = t.requests.filter((r) => r.attacker.characterConditionals?.enhancedBasic === true).at(-1)!
    const priced = kernel.actionDamage(request).hits.BASIC![0]!
    expect(hit.damage).toBeCloseTo((priced.damage / priced.scaling!) * 0.8 * 4.176, 3)
  })
})
