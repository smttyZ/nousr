import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { EngineEvents } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { DazzledByAFloweryWorld } from '../../equipment/dazzledByAFloweryWorld'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import { Sparxie, sparxieScalings } from '../../kits/sparxie'
import type { ConditionalValues, DamageRequest } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Sparxie (1501) through the real kernel: her multiples against Fribbels' own, and the switches her modules send. */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const build = {
  relicSet1: Sets.EverGloriousMagicalGirl, relicSet2: Sets.EverGloriousMagicalGirl, ornamentSet: Sets.TengokuLivestream,
  body: Stats.CD, feet: Stats.ATK_P, planarSphere: Stats.Fire_DMG, linkRope: Stats.ATK_P, substatRolls: { [Stats.CR]: 12, [Stats.CD]: 12, [Stats.ATK_P]: 6 },
}

function request(c: ConditionalValues = {}, eidolon = 0, lc: ConditionalValues = {}, set = false, enemies = 1): DamageRequest {
  return {
    attacker: {
      characterId: '1501', lightConeId: '23053', eidolon, superimposition: 1,
      characterConditionals: { enhancedBasic: true, engagementFarmingStacks: 7, punchlineStacks: 20, certifiedBangerStacks: 20, e2ThrillStacks: 0, ...c },
      lightConeConditionals: { spConsumedStacks: 0, elationBuff: false, ...lc },
    },
    teammates: [],
    build,
    setConditionals: { [Sets.TengokuLivestream]: set },
    enemy: { count: enemies, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true },
  }
}
const hits = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]!

describe('Sparxie through the Fribbels adapter', () => {
  it('has the kit multiples at every eidolon', () => {
    for (const e of [0, 3, 5, 6]) {
      const s = sparxieScalings(e)
      const basic = hits(request({}, e), 'BASIC')
      expect(basic[0]!.scaling).toBeCloseTo(s.bloom + 7 * s.farm, 9)
      expect(basic[1]!.scaling).toBeCloseTo(s.talentMain + 7 * s.talentBounce, 9)
      expect(hits(request({ enhancedBasic: false }, e), 'BASIC')).toHaveLength(1)
      expect(hits(request({ enhancedBasic: false }, e), 'BASIC')[0]!.scaling).toBeCloseTo(s.basic, 9)
      expect(hits(request({}, e), 'ULT')[1]!.scaling).toBeCloseTo(s.ultElation, 9)
      // Fribbels adds E6's bounces from the Punchline (20 here: 40 in all).
      expect(hits(request({}, e), 'ELATION_SKILL')[0]!.scaling).toBeCloseTo(s.elationAoe + (e >= 6 ? 40 : 20) * s.elationBounce, 9)
    }
  })

  it("the Ultimate's ATK hit has the multiple the kit computes from her live Elation", () => {
    for (const e of [0, 5]) {
      const priced = kernel.actionDamage(request({}, e))
      expect(priced.stats.ELATION!).toBeGreaterThan(0)
      expect(priced.hits.ULT![0]!.scaling).toBeCloseTo(0.6 * priced.stats.ELATION! + sparxieScalings(e).ultAtk, 9)
    }
  })

  it('takes the light cone and set switches', () => {
    const plain = hits(request(), 'BASIC')
    const stacked = hits(request({}, 0, { spConsumedStacks: 4 }), 'BASIC')
    expect(stacked[0]!.damage).toBeCloseTo(plain[0]!.damage, 4)
    expect(stacked[1]!.damage).toBeGreaterThan(plain[1]!.damage)
    expect(hits(request({}, 0, { elationBuff: true }), 'BASIC')[1]!.damage).toBeGreaterThan(plain[1]!.damage)
    const cd = kernel.actionDamage(request()).stats.CD
    expect(kernel.actionDamage(request({}, 0, {}, true)).stats.CD - cd).toBeCloseTo(0.32, 9)
  })

  it('a kit action in a one-enemy battle equals the sum of Fribbels own hits', () => {
    const battle = new Battle({
        members: [{
          key: 'sparxie', kit: Sparxie, eidolon: 0, affinitiveEidolon: false,
          stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
          kernel: { unit: { characterId: '1501', lightConeId: '23053', eidolon: 0, superimposition: 1 }, build },
          equipment: { lightCone: DazzledByAFloweryWorld, sets: [{ module: TengokuLivestream, pieces: 2 }] },
        }],
        policy: [], profile: loadEnemyProfile('generic-moc'), enemyCount: 1, weaknesses: 'all', cycles: 1,
        start: { energy: 0, skillPoints: 5, techniques: false }, kernel,
      })
      battle.elation.start()
      const seen: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (h) => seen.push(h))
      const sent: DamageRequest[] = []
      const real = kernel.actionDamage.bind(kernel)
      const spy = vi.spyOn(kernel, 'actionDamage').mockImplementation((r) => (sent.push(r), real(r)))
      battle.member('sparxie').instance.actions.skill!.use()
      spy.mockRestore()
      // What the battle sent: 7 farms from 5 points, and the modules' own switches.
      const last = sent.at(-1)!
      expect(last.attacker.characterConditionals).toMatchObject({ engagementFarmingStacks: 7, punchlineStacks: battle.elation.punchline })
      expect(last.setConditionals).toMatchObject({ [Sets.TengokuLivestream]: true })
      expect(last.attacker.lightConeConditionals).toMatchObject({ spConsumedStacks: 4, elationBuff: true })
      // The same request with the farm group undivided: one enemy takes all 7 bounces.
      const expected = hits(last, 'BASIC')
      const total = seen.reduce((a, h) => a + h.damage, 0)
      console.log(`one enemy: battle ${total.toFixed(0)}, Fribbels ${(expected[0]!.damage + expected[1]!.damage).toFixed(0)}`)
      expect(total / (expected[0]!.damage + expected[1]!.damage)).toBeCloseTo(1, 2)
  })
})



