import { beforeAll, describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { LandausChoice } from '../../equipment/landausChoice'
import { LushakaTheSunkenSeas } from '../../equipment/lushakaTheSunkenSeas'
import { SelfEnshroudedRecluse } from '../../equipment/selfEnshroudedRecluse'
import { TrailblazerPreservation, trailblazerPreservationScalings, TrailblazerPreservationStelle } from '../../kits/trailblazerPreservation'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageKernel, DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Trailblazer (Preservation) through the real kernel: Fribbels' multiples and element, the switches the kit relies on, and a fight
 * with the standard build.
 */

const unit = (eidolon: number, id = '8003'): KernelUnit => ({ characterId: id, lightConeId: '21009', eidolon, superimposition: 5 })
const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
let build: KernelBuild
const resolve = (id: string) => resolveStandardBuild(loadStandardBuild(id, 0), { spd: (b) => kernel.basicStats(unit(0, id), b).SPD })
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolve('8003').build
})

const enemy: NonNullable<DamageRequest['enemy']> = {
  count: 1,
  level: profile.level,
  maxToughness: profile.toughness,
  resistance: profile.res,
  elementalWeak: true,
  weaknessBroken: false,
}

const off = { enhancedBasic: false, skillActive: false, shieldActive: false, e6DefStacks: 0 }

const price = (eidolon: number, conditionals: Record<string, boolean | number> = {}, gear: KernelBuild = build, id = '8003') =>
  kernel.actionDamage({ attacker: { ...unit(eidolon, id), characterConditionals: { ...off, ...conditionals } }, teammates: [], build: gear, enemy })

describe('Trailblazer (Preservation) and Fribbels', () => {
  it.each(['8003', '8004'])('the %s standard build loads and reaches its SPD', (id) => {
    const { report } = resolve(id)
    expect(report.spd!.missedBy).toBeUndefined()
    expect(report.spd!.outOfCombat).toBeGreaterThanOrEqual(134)
  })

  it('Basic ATK, Enhanced Basic ATK and Ultimate report the sum of their ATK and DEF multiples', () => {
    for (const eidolon of [0, 1, 3, 5]) {
      const s = trailblazerPreservationScalings(eidolon)
      const def = eidolon >= 1
      const normal = price(eidolon)
      expect(normal.hits.BASIC![0]!.scaling).toBeCloseTo(s.basic + (def ? 0.25 : 0), 9)
      expect(normal.hits.ULT![0]!.scaling).toBeCloseTo(s.ultAtk + s.ultDef, 9)
      expect(price(eidolon, { enhancedBasic: true }).hits.BASIC![0]!.scaling).toBeCloseTo((eidolon >= 5 ? 1.463 : 1.35) + (def ? 0.5 : 0), 9)
    }
  })

  it('at E1 the price per 100% is for the live mix of ATK and DEF, which the kit relies on', () => {
    for (const eidolon of [1, 5]) {
      const a = price(eidolon)
      const b = price(eidolon, { enhancedBasic: true })
      // Both hits are (atk x ATK + def x DEF) x the same factor.
      const atk = eidolon >= 5 ? [1.1, 1.463] : [1, 1.35]
      const factor = a.hits.BASIC![0]!.damage / (atk[0]! * a.stats.ATK + 0.25 * a.stats.DEF)
      expect(b.hits.BASIC![0]!.damage / (atk[1]! * b.stats.ATK + 0.5 * b.stats.DEF)).toBeCloseTo(factor, 9)
    }
  })

  it('his damage is Fire: a Fire DMG Boost sphere counts and a Physical one does nothing', () => {
    const sphere = (planarSphere: string) => price(0, {}, { ...build, planarSphere } as KernelBuild).hits.BASIC![0]!.damage
    expect(sphere('Fire DMG Boost') / sphere('Physical DMG Boost')).toBeCloseTo(1.3888, 4)
  })

  it('the Trace 3 and E6 switches raise ATK and DEF', () => {
    const base = price(6).stats
    expect(price(6, { shieldActive: true }).stats.ATK).toBeGreaterThan(base.ATK)
    const one = price(6, { e6DefStacks: 1 }).stats.DEF
    const three = price(6, { e6DefStacks: 3 }).stats.DEF
    expect(three - base.DEF).toBeCloseTo(3 * (one - base.DEF), 6)
    expect(one).toBeGreaterThan(base.DEF)
  })

  it('both ids give the same numbers', () => {
    expect(price(6, {}, build, '8004').hits).toEqual(price(6, {}, build, '8003').hits)
  })
})

describe('Trailblazer (Preservation) in a fight', () => {
  function fight(eidolon: number, kit = TrailblazerPreservation) {
    const requests: DamageRequest[] = []
    const recording: DamageKernel = {
      actionDamage(request) {
        requests.push(structuredClone(request))
        return kernel.actionDamage(request)
      },
    }
    const tb: MemberSetup = {
      key: 'tb',
      kit,
      eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 3000, baseSpd: 134 },
      kernel: { unit: unit(eidolon, kit.characterId), build },
      equipment: {
        lightCone: LandausChoice,
        sets: [{ module: SelfEnshroudedRecluse, pieces: 4 }, { module: LushakaTheSunkenSeas, pieces: 2 }],
      },
    }
    const battle = new Battle({
      members: [tb],
      policy: [
        { unit: 'tb', use: 'ultimate', when: [] },
        { unit: 'tb', use: 'skill', when: [{ what: 'tb.enhanced', is: false }] },
        { unit: 'tb', use: 'basic', when: [] },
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

  it('runs five cycles at E0 and E6 under both ids, with Enhanced Basic ATKs and Ultimates', () => {
    for (const [eidolon, kit] of [[0, TrailblazerPreservation], [6, TrailblazerPreservationStelle]] as const) {
      const t = fight(eidolon, kit)
      const result = t.battle.run()
      expect(result.totalDamage).toBeGreaterThan(0)
      expect(result.actions.some((a) => a.action === 'enhanced_basic')).toBe(true)
      expect(t.events.some((e) => e.ability === 'ULT')).toBe(true)
    }
  })

  it('at E1 an Enhanced Basic ATK deals the text\'s ATK and DEF parts on the main and the adjacent targets', () => {
    const t = fight(1)
    const actions = t.battle.member('tb').instance.actions
    t.battle.party.setEnergy('tb', 120)
    actions.ultimate!.use()
    t.events.length = 0
    t.requests.length = 0
    actions.basic!.use('enemy2')
    const request = t.requests.filter((r) => r.attacker.characterConditionals?.enhancedBasic === true).at(-1)!
    const priced = kernel.actionDamage({ ...request, enemy: { ...request.enemy!, weaknessBroken: false } })
    const { ATK, DEF } = priced.stats
    const factor = priced.hits.BASIC![0]!.damage / (1.35 * ATK + 0.5 * DEF)
    const by = (id: string) => t.events.find((e) => e.enemy === id && e.ability === 'BASIC')!.damage
    // Within 1%: the battle's enemies may differ from the request's in toughness state.
    expect(by('enemy2') / (factor * (1.35 * ATK + 0.5 * DEF))).toBeCloseTo(1, 6)
    expect(by('enemy1') / (factor * (0.54 * ATK + 0.5 * DEF))).toBeCloseTo(1, 6)
  })
})
