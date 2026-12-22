import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { himekoNovaScalings } from '../../kits/himekoNova'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Himeko • Nova through the real kernel.
 * - The parts of her Ultimate and Assist Skill sum to Fribbels' lumped multiples (single target and 3 targets, E0 to E6).
 * - Every conditional key the kit and her light cone and sets send is accepted and does what it says.
 */

const build: KernelBuild = {
  relicSet1: Sets.AsNavigatorIseeSeesIt,
  relicSet2: Sets.AsNavigatorIseeSeesIt,
  ornamentSet: Sets.FallenStarAnchorage,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 8, [Stats.CD]: 8 },
}
const A_STAR = '23060'
const enemy = (count: number) => ({ count, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true, effectResistance: 0, weaknessBroken: false })

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const defaults = {
  navigatorsSemaphore: true,
  selfUseAssistSkill: true,
  assistSkillBuff: true,
  companionVerdict: true,
  companionDecimation: false,
  e4ResPen: true,
  e6: true,
}
const unit = (eidolon: number, conditionals: Record<string, boolean> = {}, sailStacks = 0) => ({
  characterId: '1510',
  lightConeId: A_STAR,
  eidolon,
  superimposition: 1,
  characterConditionals: { ...defaults, ...conditionals },
  lightConeConditionals: { sailStacks },
})
const request = (eidolon: number, count: number, conditionals: Record<string, boolean> = {}, sailStacks = 0, extra: Partial<DamageRequest> = {}): DamageRequest => ({
  attacker: unit(eidolon, conditionals, sailStacks),
  teammates: [],
  build,
  setConditionals: { 'As Navigator Isee Sees It': 1, 'Fallen Star Anchorage': false },
  enemy: enemy(count),
  ...extra,
})

describe('Himeko • Nova through the real kernel', () => {
  it("the kit's Ultimate and Assist parts sum to Fribbels' multiples, per target on average", () => {
    for (const eidolon of [0, 1, 3, 5, 6]) {
      for (const count of [1, 3]) {
        const s = himekoNovaScalings(eidolon)
        // The kit's sequence with B3: Source 3 at the start; E0 to E5 spend 3 in each of 3 Pulses, E6 spends 6, 6, 2.
        const ultOf = (pulses: number[]) =>
          6 * s.beam +
          pulses.reduce((a, spent) => a + s.pulseAoe + ((s.pulseRandom + 0.3) * spent) / count + (eidolon >= 6 && spent >= 6 ? 1.6 : 0), 0) +
          (3 * s.finalHit) / count
        // Fribbels prices all three Pulses at the same Source Energy (6 at E6). Below E6 that is the kit's 3, 3, 3. At E6 the
        // kit can only spend 6, 6, 2 (3 to start and 2 per Beam are 15), so it is lower by the difference of the third Pulse.
        const ult = ultOf(eidolon >= 6 ? [6, 6, 6] : [3, 3, 3])
        const assist = s.selfAssistAoe + (s.selfAssistRandom * s.selfAssistHits) / count
        const hits = kernel.actionDamage(request(eidolon, count)).hits
        expect(hits.ULT![0]!.scaling!).toBeCloseTo(ult, 6)
        expect(hits.UNIQUE![0]!.scaling!).toBeCloseTo(assist, 6)
        expect(hits.BASIC![0]!.scaling!).toBeCloseTo(s.basic, 6)
        const ally = kernel.actionDamage(request(eidolon, count, { selfUseAssistSkill: false })).hits
        expect(ally.UNIQUE![0]!.scaling!).toBeCloseTo(s.allyAssistAoe + (s.allyAssistRandom * 3) / count, 6)
      }
    }
  })

  it('has a Break ability, so her weakness breaks can be priced', () => {
    expect(kernel.actionDamage(request(0, 1)).hits.BREAK).toBeDefined()
  })

  it('each switch moves the stat or the damage it names', () => {
    const run = (c: Record<string, boolean>, eidolon = 0) => kernel.actionDamage(request(eidolon, 1, c))
    const total = (c: Record<string, boolean>, k: 'ULT' | 'UNIQUE', eidolon = 0) => run(c, eidolon).hits[k]![0]!.damage
    expect(run({}).stats.CD - run({ assistSkillBuff: false }).stats.CD).toBeCloseTo(0.8, 6)
    expect(total({}, 'ULT')).toBeGreaterThan(total({ navigatorsSemaphore: false }, 'ULT'))
    expect(total({}, 'ULT')).toBeGreaterThan(total({ companionVerdict: false }, 'ULT'))
    expect(total({ companionDecimation: true }, 'UNIQUE')).toBeGreaterThan(total({}, 'UNIQUE'))
    expect(total({}, 'UNIQUE', 6)).toBeGreaterThan(total({ e6: false }, 'UNIQUE', 6))
    expect(total({}, 'UNIQUE', 4)).toBeGreaterThan(total({ e4ResPen: false }, 'UNIQUE', 4))
  })

  it('Sail: Assist damage per stack, Ultimate damage only at 3', () => {
    const at = (stacks: number) => kernel.actionDamage(request(0, 1, {}, stacks)).hits
    const assist = [0, 1, 2, 3].map((n) => at(n).UNIQUE![0]!.damage)
    expect(assist[1]!).toBeGreaterThan(assist[0]!)
    expect(assist[2]!).toBeGreaterThan(assist[1]!)
    expect(assist[3]!).toBeGreaterThan(assist[2]!)
    expect(at(2).ULT![0]!.damage).toBeCloseTo(at(0).ULT![0]!.damage, 3)
    expect(at(3).ULT![0]!.damage).toBeGreaterThan(at(2).ULT![0]!.damage)
  })

  it('As Navigator stacks and Fallen Star Anchorage are read', () => {
    const at = (stacks: number, anchorage: boolean) => kernel.actionDamage(request(0, 1, {}, 0, { setConditionals: { 'As Navigator Isee Sees It': stacks, 'Fallen Star Anchorage': anchorage } }))
    expect(at(3, false).hits.ULT![0]!.damage).toBeGreaterThan(at(0, false).hits.ULT![0]!.damage)
    expect(at(0, true).stats.CD - at(0, false).stats.CD).toBeCloseTo(0.32, 6)
  })
})
