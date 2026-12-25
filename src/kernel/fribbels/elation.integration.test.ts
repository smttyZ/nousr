import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import type { ConditionalValues, DamageRequest, InjectedBuff } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Elation DMG through the adapter, on Yao Guang (1502): what `src/battle/elation.ts` needs of the kernel. A hit has a plain multiple, the
 * live Punchline reaches it, and Elation and merrymake can be injected. The Punchline factor is 1 + 5P / (P + 240) (Fribbels'
 * `ElationDamageFunction`).
 */
const factor = (punchline: number) => 1 + (5 * punchline) / (punchline + 240)

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const request = (characterConditionals: ConditionalValues, injectedBuffs?: InjectedBuff[]): DamageRequest => ({
  attacker: { characterId: '1502', lightConeId: '20000', eidolon: 0, superimposition: 1, characterConditionals: { traceSpdElation: false, ...characterConditionals } },
  teammates: [],
  build: {
    relicSet1: Sets.MusketeerOfWildWheat, relicSet2: Sets.MusketeerOfWildWheat, ornamentSet: Sets.InertSalsotto,
    body: Stats.CD, feet: Stats.SPD, planarSphere: Stats.HP_P, linkRope: Stats.HP_P, substatRolls: { [Stats.CR]: 10, [Stats.CD]: 10 },
  },
  enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true },
  ...(injectedBuffs && { injectedBuffs }),
})
const skill = (r: DamageRequest) => kernel.actionDamage(r).hits.ELATION_SKILL![0]!

describe('Elation DMG through the Fribbels adapter', () => {
  it('has a plain multiple: 100% plus 5 hits of 20% on one enemy', () => {
    expect(skill(request({ punchlineStacks: 20 })).scaling).toBeCloseTo(2, 12)
  })

  it('follows the Punchline given, by the game formula', () => {
    const base = skill(request({ punchlineStacks: 0 })).damage
    expect(base).toBeGreaterThan(0)
    for (const p of [20, 60, 240, 1000]) expect(skill(request({ punchlineStacks: p })).damage / base).toBeCloseTo(factor(p), 6)
  })

  it('refuses a slider value Fribbels would clamp without a word', () => {
    // Acheron's Nightmare: capped at 3 stacks by her text.
    const acheron = (stacks: number) => {
      const r = request({})
      return kernel.actionDamage({ ...r, attacker: { ...r.attacker, characterId: '1308', lightConeId: '23024', characterConditionals: { thunderCoreStacks: stacks } } })
    }
    expect(() => acheron(3)).not.toThrow()
    expect(() => acheron(4)).toThrow('outside Fribbels')
    expect(() => acheron(-1)).toThrow('outside Fribbels')
  })

  it('takes injected Elation and merrymake', () => {
    const plain = skill(request({ punchlineStacks: 20, skillZoneActive: false })).damage
    const more = (stat: InjectedBuff['stat'], value: number) =>
      skill(request({ punchlineStacks: 20, skillZoneActive: false }, [{ stat, value, target: 'self', label: 'test' }])).damage / plain
    // Merrymake is a factor of its own: +15% is x1.15. Elation adds to the Elation she has: equal steps add equal damage.
    expect(more('MERRYMAKE', 0.15)).toBeCloseTo(1.15, 6)
    expect(more('ELATION', 0.4) - 1).toBeCloseTo(2 * (more('ELATION', 0.2) - 1), 6)
    expect(more('ELATION', 0.2)).toBeGreaterThan(1.05)
  })

  it('reports the Elation of the attacker', () => {
    const at = (value: number) => kernel.actionDamage(request({ skillZoneActive: false }, [{ stat: 'ELATION', value, target: 'self', label: 'test' }])).stats.ELATION!
    expect(at(0.3) - at(0)).toBeCloseTo(0.3, 9)
  })

  it("gives a hit that scales with ATK and Elation the multiple it comes to (Sparxie's Ultimate: 60% of her Elation + 50%)", () => {
    const at = (value: number) => {
      const r = request({}, [{ stat: 'ELATION', value, target: 'self', label: 'test' }])
      const answer = kernel.actionDamage({ ...r, attacker: { characterId: '1501', lightConeId: '20000', eidolon: 0, superimposition: 1 } })
      return { hit: answer.hits.ULT![0]!, elation: answer.stats.ELATION! }
    }
    const [low, high] = [at(0), at(0.5)]
    for (const { hit, elation } of [low, high]) expect(hit.scaling).toBeCloseTo(0.6 * elation + 0.5, 9)
    expect(high.elation).toBeGreaterThan(low.elation)
    // The price per 100% stays the same: the multiple is all that moved.
    expect(high.hit.damage / high.hit.scaling!).toBeCloseTo(low.hit.damage / low.hit.scaling!, 6)
  })

  describe("an Elation hit a teammate gives (Yao Guang's Great Boon on Pearl's Basic ATK)", () => {
    const pearl = (yaoGuang: ConditionalValues, extra: Partial<DamageRequest> = {}): DamageRequest => {
      const base = request({})
      return {
        ...base,
        attacker: { characterId: '1503', lightConeId: '20000', eidolon: 0, superimposition: 1 },
        teammates: [{ characterId: '1502', lightConeId: '20000', eidolon: 0, superimposition: 1, characterConditionals: { skillZoneActive: false, consumesSkillPoints: false, teammateCertifiedBangerStacks: 40, ...yaoGuang } }],
        ...extra,
      }
    }
    // Her Elation above the attacker's (3), and below it (0): the higher of the two counts.
    for (const minElation of [0, 3]) {
      it(`is Fribbels' own number with her Elation at ${minElation}`, () => {
        const own = kernel.actionDamage(pearl({ certifiedBanger: true, teammateElationValue: minElation }))
        const without = kernel.actionDamage(pearl({ certifiedBanger: false, teammateElationValue: minElation }))
        const added = own.hits.BASIC!.slice(without.hits.BASIC!.length)
        expect(added).toHaveLength(1)
        const mine = kernel.actionDamage(
          pearl({ certifiedBanger: false, teammateElationValue: minElation }, { extraHits: [{ id: 'boon', damageType: 'ELATION', multiple: added[0]!.scaling!, punchline: 40, minElation }] }),
        )
        expect(mine.hits.EXTRA![0]!.scaling).toBeCloseTo(added[0]!.scaling!, 12)
        expect(mine.hits.EXTRA![0]!.damage).toBeCloseTo(added[0]!.damage, 4)
      })
    }

    it('refuses a bad number', () => {
      const bad = (fields: object) => () => kernel.actionDamage(pearl({}, { extraHits: [{ id: 'boon', damageType: 'ELATION', multiple: 1, punchline: 40, ...fields }] }))
      for (const field of ['multiple', 'punchline', 'minElation']) expect(bad({ [field]: -1 })).toThrow(`${field} must be 0 or more`)
    })
  })
})
