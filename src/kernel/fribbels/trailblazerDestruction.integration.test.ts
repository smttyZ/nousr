import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { RutilantArena } from '../../equipment/rutilantArena'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { OnTheFallOfAnAeon } from '../../equipment/onTheFallOfAnAeon'
import { TrailblazerDestruction, TrailblazerDestructionStelle, trailblazerDestructionScalings } from '../../kits/trailblazerDestruction'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Destruction Trailblazer through the real kernel. */
const build: KernelBuild = {
  relicSet1: Sets.ScholarLostInErudition,
  relicSet2: Sets.ScholarLostInErudition,
  ornamentSet: Sets.RutilantArena,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 3, [Stats.CR]: 9, [Stats.CD]: 12 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number, characterId = '8001') => ({ characterId, lightConeId: '24000', eidolon, superimposition: 1 })

interface State {
  stacks: number
  homeRun: boolean
  lcStacks: number
  lcDmg: boolean
  broken?: boolean
}
const request = (eidolon: number, state: State, injected: InjectedBuff[] = [], characterId = '8001'): DamageRequest => ({
  attacker: {
    ...unit(eidolon, characterId),
    characterConditionals: { talentStacks: state.stacks, enhancedUlt: state.homeRun },
    lightConeConditionals: { atkBoostStacks: state.lcStacks, weaknessBreakDmgBuff: state.lcDmg },
  },
  setConditionals: { 'Scholar Lost in Erudition': false },
  teammates: [],
  injectedBuffs: injected,
  build,
  enemy: { count: 3, level: profile.level, maxToughness: 100_000, resistance: profile.res, elementalWeak: true, weaknessBroken: state.broken ?? false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!
const base: State = { stacks: 0, homeRun: false, lcStacks: 0, lcDmg: false }
const cancel: InjectedBuff = { stat: 'DMG_PERCENT', value: -0.25, target: 'self', abilityKind: 'SKILL' }

describe("Trailblazer (Destruction): Fribbels' hits agree with the kit text", () => {
  for (const eidolon of [0, 3, 5]) {
    for (const id of ['8001', '8002']) {
      it(`${id} E${eidolon}: Basic, Skill and both Ultimates`, () => {
        const s = trailblazerDestructionScalings(eidolon)
        const single = request(eidolon, base, [], id)
        expect(hit(single, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
        expect(hit(single, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
        expect(hit(single, 'ULT').scaling).toBeCloseTo(s.ultSingle, 12)
        expect(hit(request(eidolon, { ...base, homeRun: true }, [], id), 'ULT').scaling).toBeCloseTo(s.ultMain, 12)
      })
    }
  }

  it('the switches move the price: Talent, B3, E4 on a broken enemy, the light cone', () => {
    const price = (e: number, state: Partial<State>, ability = 'ULT') => rate(hit(request(e, { ...base, ...state }), ability))
    for (const state of [{ stacks: 2 }, { homeRun: true }, { lcStacks: 4 }, { lcDmg: true }]) expect(price(0, state)).toBeGreaterThan(price(0, {}))
    expect(price(4, { broken: true }) / price(4, {})).toBeGreaterThan(price(3, { broken: true }) / price(3, {}))
  })

  it('the B3 cancel takes exactly the 25% off the Skill and touches neither Basic, Ultimate nor Break', () => {
    // Glamoth boosts every ability alike (Rutilant Arena would boost the Skill and not the Ultimate).
    const even = (injected: InjectedBuff[] = []): DamageRequest => ({ ...request(0, base, injected), build: { ...build, ornamentSet: Sets.FirmamentFrontlineGlamoth } })
    const plain = even()
    const cut = even([cancel])
    expect(rate(hit(cut, 'SKILL'))).toBeLessThan(rate(hit(plain, 'SKILL')))
    // What is left is priced as the Ultimate without B3, apart from Scholar, which Skill and Ultimate both get.
    expect(rate(hit(cut, 'SKILL'))).toBeCloseTo(rate(hit(plain, 'ULT')), 6)
    for (const ability of ['BASIC', 'ULT']) expect(rate(hit(cut, ability))).toBeCloseTo(rate(hit(plain, ability)), 8)
    expect(hit(cut, 'BREAK').damage).toBeCloseTo(hit(plain, 'BREAK').damage, 8)
  })
})

const trailblazer = (eidolon: number, stelle = false): MemberSetup => ({
  key: 'tb',
  kit: stelle ? TrailblazerDestructionStelle : TrailblazerDestruction,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon, stelle ? '8002' : '8001'), build },
  equipment: { lightCone: OnTheFallOfAnAeon, sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: RutilantArena, pieces: 2 }] },
})

describe('Trailblazer (Destruction) through the real kernel', () => {
  for (const [eidolon, stelle] of [[0, false], [5, true]] as const) {
    it(`E${eidolon}: the Home Run Ultimate, target and neighbours`, () => {
      const battle = new Battle({ members: [trailblazer(eidolon, stelle)], policy: [], profile: { ...profile, toughness: 100_000 }, enemyCount: 3, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const s = trailblazerDestructionScalings(eidolon)
      battle.party.setEnergy('tb', 120)
      battle.member('tb').instance.actions.ultimate!.use()
      const id = stelle ? '8002' : '8001'
      const state = { ...base, lcStacks: 1 }
      const main = rate(hit(request(eidolon, { ...state, homeRun: true }, [], id), 'ULT'))
      const side = rate(hit(request(eidolon, state, [], id), 'ULT'))
      expect(dealt.find((d) => d.enemy === battle.primary)!.damage).toBeCloseTo(main * s.ultMain, 4)
      const others = dealt.filter((d) => d.enemy !== battle.primary)
      expect(others).toHaveLength(2)
      for (const d of others) expect(d.damage).toBeCloseTo(side * s.ultAdjacent, 4)
    })
  }

  it('the shipped standard builds load and price', () => {
    for (const id of ['8001', '8002']) {
      const file = loadStandardBuild(id, 0)
      const resolved = resolveStandardBuild(file)
      const stats = kernel.basicStats(unit(0, id), resolved.build)
      expect(stats.SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
    }
  })
})
