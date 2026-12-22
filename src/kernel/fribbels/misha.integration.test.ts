import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { IndeliblePromise } from '../../equipment/indeliblePromise'
import { RutilantArena } from '../../equipment/rutilantArena'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { Misha, mishaScalings } from '../../kits/misha'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import { EXTRA_ABILITY, type DamageRequest, type KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Misha through the real kernel: every hit the kit deals is priced as Fribbels prices it for the state it is dealt in. */
const build: KernelBuild = {
  relicSet1: Sets.ScholarLostInErudition,
  relicSet2: Sets.ScholarLostInErudition,
  ornamentSet: Sets.RutilantArena,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Ice_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 10, [Stats.CD]: 12 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1312', lightConeId: '21042', eidolon, superimposition: 1 })

interface State {
  frozen: boolean
  crBuff: boolean
  hits: number
  e2: boolean
  e6: boolean
}

const request = (eidolon: number, state: State): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: { ultHitsOnTarget: state.hits, enemyFrozen: state.frozen, e2DefReduction: state.e2, e6UltDmgBoost: state.e6 },
    lightConeConditionals: { crBuff: state.crBuff },
  },
  extraHits: [{ id: 'misha.frozen', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }],
  teammates: [],
  build,
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string, index = 0) => kernel.actionDamage(r).hits[ability]![index]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!

describe('Misha: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 3, 4, 5]) {
    it(`E${eidolon}: BASIC, SKILL and the Ultimate of 1 and 10 hits`, () => {
      const s = mishaScalings(eidolon)
      // Fribbels has 65% from E3 where the text says 64.8%; the kit prices per 100% and applies the text's.
      const ult = (eidolon >= 3 ? 0.65 : s.ultHit) + (eidolon >= 4 ? 0.06 : 0)
      for (const hits of [1, 10]) {
        const r = request(eidolon, { frozen: true, crBuff: true, hits, e2: false, e6: false })
        expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
        expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skillMain, 12)
        expect(hit(r, 'ULT').scaling).toBeCloseTo(ult * hits, 12)
      }
    })
  }

  it('the switches each move the price: Freeze, CRIT Rate, E2, E6', () => {
    const base: State = { frozen: false, crBuff: false, hits: 3, e2: false, e6: false }
    const price = (state: Partial<State>) => rate(hit(request(6, { ...base, ...state }), 'ULT'))
    for (const key of ['frozen', 'crBuff', 'e2', 'e6'] as const) expect(price({ [key]: true })).toBeGreaterThan(price({}))
  })
})

const misha = (eidolon: number): MemberSetup => ({
  key: 'mi',
  kit: Misha,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: IndeliblePromise, sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: RutilantArena, pieces: 2 }] },
})

describe('Misha through the real kernel', () => {
  for (const eidolon of [0, 2, 6]) {
    it(`E${eidolon}: the Ultimate, then the Frozen DMG`, () => {
      const battle = new Battle({ members: [misha(eidolon)], policy: [], profile: { ...profile, toughness: 10_000 }, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const s = mishaScalings(eidolon)
      // E1 adds 1 hit for the one enemy.
      const hits = eidolon >= 1 ? 4 : 3
      const perHit = s.ultHit + (eidolon >= 4 ? 0.06 : 0)
      const state: State = { frozen: true, crBuff: true, hits, e2: eidolon >= 2, e6: eidolon >= 6 }
      battle.party.setEnergy('mi', 100)
      battle.member('mi').instance.actions.ultimate!.use()
      const ult = dealt.filter((d) => d.ability === 'ULT').reduce((sum, d) => sum + d.damage, 0)
      // Scholar 4pc is in the real request too; take the price from the same battle state.
      const priced = request(eidolon, state)
      priced.enemy!.maxToughness = 10_000
      priced.setConditionals = { 'Scholar Lost in Erudition': false }
      expect(ult).toBeCloseTo(rate(hit(priced, 'ULT')) * perHit * hits, 4)

      battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo)
      const frozen = dealt.filter((d) => d.ability === EXTRA_ABILITY).reduce((sum, d) => sum + d.damage, 0)
      expect(frozen).toBeCloseTo(rate(hit(priced, EXTRA_ABILITY)) * s.frozen, 4)
    })
  }

  it('the shipped standard build loads and prices', () => {
    const file = loadStandardBuild('1312', 0)
    expect(file.name).toBe('Misha')
    const resolved = resolveStandardBuild(file)
    const stats = kernel.basicStats({ characterId: '1312', lightConeId: '21042', eidolon: 0, superimposition: 1 }, resolved.build)
    expect(stats.SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
  })
})
