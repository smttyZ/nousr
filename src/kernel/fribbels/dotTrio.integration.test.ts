import { beforeAll, describe, expect, it } from 'vitest'
import { Sets } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleSetup, MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import type { LightConeModule } from '../../equipment/equipment'
import { PatienceIsAllYouNeed } from '../../equipment/patienceIsAllYouNeed'
import { PrisonerInDeepConfinement } from '../../equipment/prisonerInDeepConfinement'
import { ResolutionShinesAsPearlsOfSweat } from '../../equipment/resolutionShinesAsPearlsOfSweat'
import { RevelryByTheSea } from '../../equipment/revelryByTheSea'
import { Guinaifen, guinaifenScalings } from '../../kits/guinaifen'
import { Kafka, kafkaScalings } from '../../kits/kafka'
import type { Kit } from '../../kits/kit'
import { Luka, lukaScalings } from '../../kits/luka'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Kafka (buffed, 1005b1), Guinaifen (1210) and Luka (1111) through the real kernel, on their standard builds: Fribbels' hits
 * agree with the text, a single action is Fribbels' own number, and the three run whole battles with 1, 3 and 5 enemies.
 */
const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

interface Who {
  key: string
  kit: Kit
  file: [string, number]
  kernelId: string
  lightCone: LightConeModule
  superimposition: number
}
const KAFKA: Who = { key: 'k', kit: Kafka, file: ['1005', 1], kernelId: '1005b1', lightCone: PatienceIsAllYouNeed, superimposition: 1 }
const GUINAIFEN: Who = { key: 'g', kit: Guinaifen, file: ['1210', 0], kernelId: '1210', lightCone: ResolutionShinesAsPearlsOfSweat, superimposition: 5 }
const LUKA: Who = { key: 'l', kit: Luka, file: ['1111', 0], kernelId: '1111', lightCone: ResolutionShinesAsPearlsOfSweat, superimposition: 5 }

const unit = (w: Who, eidolon: number) => ({ characterId: w.kernelId, lightConeId: w.lightCone.id, eidolon, superimposition: w.superimposition })
const resolve = (w: Who) => resolveStandardBuild(loadStandardBuild(...w.file), { spd: (b) => kernel.basicStats(unit(w, 0), b).SPD })
const buildOf = (w: Who): KernelBuild => resolve(w).build

const request = (w: Who, eidolon: number, conditionals: Record<string, number | boolean>, lc: Record<string, number | boolean> = {}): DamageRequest => ({
  attacker: { ...unit(w, eidolon), characterConditionals: conditionals, lightConeConditionals: lc },
  teammates: [],
  build: buildOf(w),
  setConditionals: { [Sets.PrisonerInDeepConfinement]: 0 },
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!

const member = (w: Who, eidolon: number): MemberSetup => ({
  key: w.key,
  kit: w.kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(w, eidolon), build: buildOf(w) },
  equipment: { lightCone: w.lightCone, sets: [{ module: PrisonerInDeepConfinement, pieces: 4 }, { module: RevelryByTheSea, pieces: 2 }] },
})

function fight(who: Who[], eidolon: number, extra: Partial<BattleSetup> = {}) {
  const battle = new Battle({
    members: who.map((w) => member(w, eidolon)), policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false }, kernel, ...extra,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const after = (run: () => void) => {
    const before = dealt.length
    run()
    return dealt.slice(before).filter((d) => d.ability !== 'BREAK')
  }
  const use = (key: string, name: string) => after(() => battle.member(key).instance.actions[name]!.use())
  const enemyTurn = () => after(() => battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo))
  return { battle, dealt, after, use, enemyTurn }
}

describe('Fribbels\' hits agree with the kit text', () => {
  for (const e of [0, 3, 5, 6]) {
    it(`Kafka E${e}`, () => {
      const s = kafkaScalings(e)
      const r = request(KAFKA, e, { ehrBasedBuff: true, e1DotDmgReceivedDebuff: false, e2TeamDotDmg: true, tickCoefficient: 1 }, { spdStacks: 0 })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(r, 'FUA').scaling).toBeCloseTo(s.fua, 12)
      expect(hit(r, 'DOT').scaling).toBeCloseTo(s.dot + (e >= 6 ? 1.56 : 0), 12)
    })
    it(`Guinaifen E${e}`, () => {
      const s = guinaifenScalings(e)
      const r = request(GUINAIFEN, e, { talentDebuffStacks: 0, enemyBurned: true, skillDot: true, e1EffectResShred: false, e2BurnMultiBoost: false }, { targetEnsnared: false })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      // Fribbels rounds the Burn (2.182 and 2.40 for the text's 2.18208 and 2.400324); the kit deals the text's.
      expect(hit(r, 'DOT').scaling).toBeCloseTo(s.dot, 2)
    })
    it(`Luka E${e}`, () => {
      const s = lukaScalings(e)
      const state = { targetUltDebuffed: false, e1TargetBleeding: false, e4TalentStacks: 0, tickCoefficient: 1 }
      const plain = request(LUKA, e, { ...state, basicEnhanced: false, basicEnhancedExtraHits: 0 }, { targetEnsnared: false })
      expect(hit(plain, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(plain, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(plain, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(plain, 'DOT').scaling).toBeCloseTo(s.bleedCap, 12)
      const enhanced = request(LUKA, e, { ...state, basicEnhanced: true, basicEnhancedExtraHits: 1.5 }, { targetEnsnared: false })
      expect(hit(enhanced, 'BASIC').scaling).toBeCloseTo(s.punch * 4.5 + s.uppercut, 12)
    })
  }
})

describe('a single action is Fribbels\' own number', () => {
  it('Kafka: Basic ATK, and Patience\'s Erode ticks at 60% of the DOT price', () => {
    const t = fight([KAFKA], 0)
    const conditionals = { ehrBasedBuff: true, e1DotDmgReceivedDebuff: false, e2TeamDotDmg: true, tickCoefficient: 1 }
    const basic = t.use('k', 'basic')
    expect(basic[0]!.damage).toBeCloseTo(hit(request(KAFKA, 0, conditionals, { spdStacks: 0 }), 'BASIC').damage, 5)
    // The attack earned one SPD stack.
    expect(t.battle.timeline.modifiers.get('k', 'lightcone.23006.speed:k')!.spdPct).toBeCloseTo(0.048, 12)
    const tick = t.enemyTurn()
    const dot = hit({ ...request(KAFKA, 0, conditionals, { spdStacks: 1 }), setConditionals: { [Sets.PrisonerInDeepConfinement]: 1 } }, 'DOT')
    expect(tick.reduce((sum, d) => sum + d.damage, 0)).toBeCloseTo(rate(dot) * 0.6, 5)
  })

  it('Guinaifen: Skill on a Burned enemy, then its Burn', () => {
    const t = fight([GUINAIFEN], 0)
    const s = guinaifenScalings(0)
    const state = { talentDebuffStacks: 0, enemyBurned: true, skillDot: true, e1EffectResShred: false }
    const skill = t.use('g', 'skill')
    // Her hits have the light cone's Ensnared, the one that applies it included.
    const priced = { ...request(GUINAIFEN, 0, state, { targetEnsnared: true }), setConditionals: { [Sets.PrisonerInDeepConfinement]: 1 } }
    expect(skill[0]!.damage).toBeCloseTo(hit(priced, 'SKILL').damage, 5)
    // The Burn instance already has the Firekiss stack it gives.
    const after = { ...request(GUINAIFEN, 0, { ...state, talentDebuffStacks: 1 }, { targetEnsnared: true }), setConditionals: { [Sets.PrisonerInDeepConfinement]: 1 } }
    expect(hit(after, 'DOT').damage / hit(priced, 'DOT').damage).toBeCloseTo(1.07, 9)
    expect(t.enemyTurn()[0]!.damage).toBeCloseTo(rate(hit(after, 'DOT')) * s.dot, 5)
  })

  it('Luka: Skill, then Sky-Shatter Fist and its 85% Bleed', () => {
    const t = fight([LUKA], 0)
    const state = { targetUltDebuffed: false, e1TargetBleeding: false, e4TalentStacks: 0, tickCoefficient: 1 }
    const skill = t.use('l', 'skill')
    const clean = request(LUKA, 0, { ...state, basicEnhanced: false, basicEnhancedExtraHits: 1.5 }, { targetEnsnared: true })
    expect(skill[0]!.damage).toBeCloseTo(hit(clean, 'SKILL').damage, 5)
    const enhanced = t.use('l', 'basic')
    const on = { ...request(LUKA, 0, { ...state, basicEnhanced: true, basicEnhancedExtraHits: 1.5 }, { targetEnsnared: true }), setConditionals: { [Sets.PrisonerInDeepConfinement]: 1 } }
    expect(enhanced[0]!.damage).toBeCloseTo(hit(on, 'BASIC').damage, 5)
    const bleed = Math.min(3.38, (0.24 * t.battle.enemyHp('enemy1').max) / t.battle.combatStats('l').ATK)
    expect(enhanced[1]!.damage).toBeCloseTo(rate(hit(on, 'DOT')) * bleed * 0.85, 5)
  })
})

describe('whole battles with the three, their light cones and standard builds', { timeout: 60_000 }, () => {
  it('the standard builds load and meet their SPD', () => {
    for (const w of [KAFKA, GUINAIFEN, LUKA]) {
      const { build, report } = resolve(w)
      expect(report.spd).toBeDefined()
      expect(kernel.basicStats(unit(w, 0), build).SPD).toBeGreaterThanOrEqual(133.34)
    }
    // Her own trace asks for 75% Effect Hit Rate.
    expect(kernel.basicStats(unit(KAFKA, 0), buildOf(KAFKA)).EHR).toBeGreaterThanOrEqual(0.75)
  })

  const policy = ['k', 'g', 'l'].flatMap((u) => [
    { unit: u, use: 'ultimate', when: [] },
    { unit: u, use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
    { unit: u, use: 'basic', when: [] },
  ]) as BattleSetup['policy']

  for (const enemyCount of [1, 3, 5]) {
    for (const eidolon of [0, 6]) {
      it(`${enemyCount} enemies, E${eidolon}, techniques on`, () => {
        const t = fight([KAFKA, GUINAIFEN, LUKA], eidolon, { policy, enemyCount, cycles: 4, start: { energy: 0.5, skillPoints: 3, techniques: true } })
        const actions: EngineEvents['actionUsed'][] = []
        t.battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
        const result = t.battle.run()
        expect(Number.isFinite(result.totalDamage) && result.totalDamage > 0).toBe(true)
        for (const d of t.dealt) expect(Number.isFinite(d.damage)).toBe(true)
        for (const name of ['talent_follow_up', 'enhanced_basic', 'skill', 'ultimate']) {
          expect(actions.map((a) => a.action)).toContain(name)
        }
        for (const source of ['k', 'g', 'l']) expect(t.dealt.some((d) => d.attacker === source && d.ability === 'DOT')).toBe(true)
      })
    }
  }
})
