import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { DivinerOfDistantReach } from '../../equipment/divinerOfDistantReach'
import { EverGloriousMagicalGirl } from '../../equipment/everGloriousMagicalGirl'
import { WhenSheDecidedToSee } from '../../equipment/whenSheDecidedToSee'
import { lightConeWithoutBehaviour, setWithoutBehaviour } from '../../equipment/equipment'
import { Tribbie } from '../../kits/tribbie'
import { YaoGuang } from '../../kits/yaoGuang'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const profile = loadEnemyProfile('generic-moc')
const build: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl, relicSet2: Sets.EverGloriousMagicalGirl, ornamentSet: Sets.InertSalsotto,
  body: Stats.CR, feet: Stats.SPD, planarSphere: Stats.HP_P, linkRope: Stats.HP_P, substatRolls: { [Stats.CR]: 8, [Stats.CD]: 12, [Stats.SPD]: 4 },
}
const diviner: KernelBuild = { ...build, relicSet1: Sets.DivinerOfDistantReach, relicSet2: Sets.DivinerOfDistantReach }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const yg = (conditionals: Record<string, number | boolean> = {}, eidolon = 0): DamageRequest['attacker'] => ({
  characterId: '1502', lightConeId: '23054', eidolon, superimposition: 1, characterConditionals: conditionals,
})
const price = (attacker: DamageRequest['attacker'], extra: Partial<DamageRequest> = {}) =>
  kernel.actionDamage({ attacker, teammates: [], build, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }, ...extra })

describe('Yao Guang in the Fribbels kernel', () => {
  it('appends the Great Boon as hit 1 of her BASIC, 20% (22% at E5) with the Certified Banger count, and only with Banger', () => {
    for (const [eidolon, scaling] of [[0, 0.2], [5, 0.22]] as const) {
      const on = price(yg({ certifiedBanger: true, certifiedBangerStacks: 60 }, eidolon))
      expect(on.hits.BASIC).toHaveLength(2)
      expect(on.hits.BASIC![1]!.scaling).toBeCloseTo(scaling, 12)
    }
    expect(price(yg({ certifiedBanger: false })).hits.BASIC).toHaveLength(1)
    const boon = (stacks: number) => price(yg({ certifiedBanger: true, certifiedBangerStacks: stacks })).hits.BASIC![1]!.damage
    expect(boon(240) / boon(0)).toBeCloseTo(1 + 2.5, 6)
  })

  it('gives a teammate RES PEN, the Zone share and Woe, and appends no hit to them with certifiedBanger off', () => {
    // Her own Zone off: its Vulnerability would add to Woe's.
    const tribbie = { characterId: '1403', lightConeId: '21018', eidolon: 0, superimposition: 1, characterConditionals: { ultZone: false } }
    const teammate = (c: Record<string, number | boolean>) => price(tribbie, {
      teammates: [{ ...yg({ certifiedBanger: false, ultResPenBuff: false, woesWhisperVulnerability: false, skillZoneActive: false, ...c }) }],
    })
    const plain = teammate({})
    expect(plain.hits.BASIC).toHaveLength(price(tribbie).hits.BASIC!.length)
    expect(teammate({ ultResPenBuff: true }).hits.BASIC![0]!.damage).toBeGreaterThan(plain.hits.BASIC![0]!.damage)
    expect(teammate({ woesWhisperVulnerability: true }).hits.BASIC![0]!.damage / plain.hits.BASIC![0]!.damage).toBeCloseTo(1.16, 6)
  })

  it('reports the Elation the Zone gives her apart from her own, so only her own is shared', () => {
    const off = price(yg({ skillZoneActive: false })).stats
    const on = price(yg({ skillZoneActive: true })).stats
    expect(off.SHARED_ELATION).toBe(0)
    expect(on.SHARED_ELATION).toBeCloseTo(0.2 * off.ELATION!, 6)
    expect(on.ELATION! - on.SHARED_ELATION!).toBeCloseTo(off.ELATION!, 6)
  })

  it('knows the set conditionals the modules name', () => {
    const elationSkill = (b: KernelBuild, setConditionals: Record<string, number | boolean>) =>
      price(yg({ punchlineStacks: 20 }), { build: b, setConditionals }).hits.ELATION_SKILL![0]!.damage
    expect(elationSkill(build, { [Sets.EverGloriousMagicalGirl]: 10 })).toBeGreaterThan(elationSkill(build, { [Sets.EverGloriousMagicalGirl]: 0 }))
    expect(elationSkill(diviner, { [Sets.DivinerOfDistantReach]: true })).toBeGreaterThan(elationSkill(diviner, { [Sets.DivinerOfDistantReach]: false }))
    expect([EverGloriousMagicalGirl.name, DivinerOfDistantReach.name]).toEqual([Sets.EverGloriousMagicalGirl, Sets.DivinerOfDistantReach])
  })

  it('runs a battle with her light cone and set: every ability is priced, Aha takes her extra turn', () => {
    const none = setWithoutBehaviour({ type: 'ornament', name: Sets.InertSalsotto, reason: 'Fribbels prices it' })
    const unit = (kit: typeof YaoGuang, key: string, lightConeId: string, baseSpd: number): MemberSetup => {
      const kernelUnit = { characterId: kit.characterId, lightConeId, eidolon: 0, superimposition: 1 }
      const stats = kernel.basicStats(kernelUnit, build)
      return {
        key,
        kit,
        eidolon: 0,
        affinitiveEidolon: false,
        stats: { maxHp: stats.HP, def: stats.DEF, baseSpd },
        kernel: { unit: kernelUnit, build },
        equipment: {
          lightCone: key === 'yg' ? WhenSheDecidedToSee : lightConeWithoutBehaviour({ id: lightConeId, name: 'x', reason: 'test' }),
          sets: [{ module: EverGloriousMagicalGirl, pieces: 4 }, { module: none, pieces: 2 }],
        },
      }
    }
    const battle = new Battle({
      members: [unit(YaoGuang, 'yg', '23054', 160), unit(Tribbie, 'tribbie', '21018', 120)],
      policy: [
        { unit: 'yg', use: 'ultimate', when: [] },
        { unit: 'yg', use: 'skill', when: [{ what: 'yg.zone', is: false }] },
        { unit: 'yg', use: 'basic', when: [] },
        { unit: 'tribbie', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 3,
      start: { energy: 1, skillPoints: 3, techniques: true },
      kernel,
    })
    const extraInstants: number[] = []
    battle.timeline.bus.on('ahaInstantStart', (e) => { if (e.extra) extraInstants.push(e.punchline) })
    const result = battle.run()
    expect(extraInstants[0]).toBe(20)
    expect(result.damageByAbility.yg!.ELATION_SKILL).toBeGreaterThan(0)
    expect(result.damageByAbility.yg!.BASIC).toBeGreaterThan(0)
    // Great Boon on both of them.
    expect(result.damageByAbility.yg!.EXTRA).toBeGreaterThan(0)
    expect(result.damageByAbility.tribbie!.EXTRA).toBeGreaterThan(0)
    expect(result.totalDamage).toBeGreaterThan(0)
  })
})
