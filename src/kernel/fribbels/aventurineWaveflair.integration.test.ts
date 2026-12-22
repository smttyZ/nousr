import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { EngineEvents } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { EverGloriousMagicalGirl, MAGICAL_GIRL } from '../../equipment/everGloriousMagicalGirl'
import { PunklordeStageZero } from '../../equipment/punklordeStageZero'
import { SummerRidesTheSurf } from '../../equipment/summerRidesTheSurf'
import { AventurineWaveflair, aventurineWaveflairScalings } from '../../kits/aventurineWaveflair'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, ConditionalValues, DamageRequest, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Aventurine Waveflair (1513) through the real kernel: his multiples against Fribbels' own, the switches, and his draft build. */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const build: BenchmarkBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl, relicSet2: Sets.EverGloriousMagicalGirl, ornamentSet: Sets.PunklordeStageZero,
  body: Stats.CR, feet: Stats.SPD, planarSphere: Stats.ATK_P, linkRope: Stats.ATK_P, substatRolls: { [Stats.CR]: 8, [Stats.CD]: 12, [Stats.ATK_P]: 4 },
}

const unit = (eidolon = 0): KernelUnit => ({ characterId: '1513', lightConeId: '23064', eidolon, superimposition: 1 })

function request(c: ConditionalValues = {}, eidolon = 0, lc: ConditionalValues = {}, enemies = 1): DamageRequest {
  return {
    attacker: {
      ...unit(eidolon),
      characterConditionals: {
        ultSpdBuff: false, certifiedBanger: true, certifiedBangerStacks: 40, punchlineStacks: 20,
        enhancedElationSkill: false, fervorStacks: 0, traceCdBuff: false, e4DefPen: false, ...c,
      },
      lightConeConditionals: { updraftSpdBuff: false, uptrendElationBuff: false, ...lc },
    },
    teammates: [],
    build,
    setConditionals: { [MAGICAL_GIRL]: 0 },
    enemy: { count: enemies, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true },
  }
}
const answer = (r: DamageRequest) => kernel.actionDamage(r)
const hits = (r: DamageRequest, ability: string) => answer(r).hits[ability]!

function solo(eidolon: number, resolved: BenchmarkBuild = build) {
  const basic = kernel.basicStats(unit(eidolon), resolved)
  const battle = new Battle({
    members: [{
      key: 'av', kit: AventurineWaveflair, eidolon, affinitiveEidolon: false,
      stats: { maxHp: 1e9, def: 1000, baseSpd: basic.baseSPD, spdFlat: basic.SPD - basic.baseSPD },
      kernel: { unit: unit(eidolon), build: resolved },
      equipment: {
        lightCone: SummerRidesTheSurf,
        sets: [{ module: EverGloriousMagicalGirl, pieces: 4 }, { module: PunklordeStageZero, pieces: 2 }],
      },
    }],
    policy: [], profile: loadEnemyProfile('generic-moc'), enemyCount: 1, weaknesses: 'all', cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false }, kernel,
  })
  battle.elation.start()
  const me = battle.member('av')
  me.instance.onBattleStart?.({ techniques: false })
  const damage: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (h) => damage.push(h))
  const sent: DamageRequest[] = []
  const spy = () => {
    const real = kernel.actionDamage.bind(kernel)
    return vi.spyOn(kernel, 'actionDamage').mockImplementation((r) => (sent.push(structuredClone(r)), real(r)))
  }
  return { battle, me, damage, sent, spy }
}

describe('Aventurine Waveflair through the Fribbels adapter', () => {
  it('has the kit multiples at every eidolon', () => {
    for (const e of [0, 3, 5, 6]) {
      const s = aventurineWaveflairScalings(e)
      expect(hits(request({}, e), 'BASIC')[0]!.scaling).toBeCloseTo(s.basic, 9)
      expect(hits(request({}, e), 'SKILL')[0]!.scaling).toBeCloseTo(s.skill, 9)
      expect(hits(request({}, e), 'SKILL')[1]!.scaling).toBeCloseTo(s.skillElation, 9)
      expect(hits(request({}, e), 'ULT')[0]!.scaling).toBeCloseTo(s.ult, 9)
      expect(hits(request({}, e), 'ULT')[1]!.scaling).toBeCloseTo(s.ultElation, 9)
      // One hit in Fribbels: the AoE plus the bounces shared among the enemies.
      const cheers = hits(request({}, e), 'ELATION_SKILL')
      expect(cheers).toHaveLength(1)
      expect(cheers[0]!.scaling).toBeCloseTo(s.elationAoe + 10 * s.elationBounce, 9)
      const allIn = hits(request({ enhancedElationSkill: true, fervorStacks: 30 }, e), 'ELATION_SKILL')
      expect(allIn[0]!.scaling).toBeCloseTo(s.elationAoe + 10 * s.elationBounce + 30 * s.fervorBounce, 9)
    }
  })

  it('takes E2\'s 50 Fervor, and refuses more than 30 below it', () => {
    expect(() => answer(request({ fervorStacks: 50 }, 2))).not.toThrow()
    expect(() => answer(request({ fervorStacks: 31 }, 1))).toThrow()
  })

  it('has no Elation hit on Skill and Ultimate without Certified Banger', () => {
    expect(hits(request({ certifiedBanger: false, certifiedBangerStacks: 0 }), 'SKILL')).toHaveLength(1)
    expect(hits(request({ certifiedBanger: false, certifiedBangerStacks: 0 }), 'ULT')).toHaveLength(1)
  })

  it('every switch the kit and light cone send is live', () => {
    const plain = answer(request({}, 6))
    expect(answer(request({ ultSpdBuff: true }, 6)).stats.SPD).toBeGreaterThan(plain.stats.SPD)
    expect(answer(request({ traceCdBuff: true }, 6)).stats.CD - plain.stats.CD).toBeCloseTo(0.48, 6)
    expect(answer(request({ e4DefPen: true }, 6)).damage.SKILL).toBeGreaterThan(plain.damage.SKILL!)
    for (const [key, e] of [['e1ResPen', 1], ['e6Merrymaking', 6]] as const) {
      expect(answer(request({ [key]: false }, e)).damage.ELATION_SKILL).toBeLessThan(answer(request({}, e)).damage.ELATION_SKILL!)
    }
    expect(answer(request({ spdElationConversion: false }, 0, { updraftSpdBuff: true }))!.stats.ELATION)
      .toBeLessThan(answer(request({}, 0, { updraftSpdBuff: true })).stats.ELATION!)
    const base = answer(request())
    const updraft = answer(request({}, 0, { updraftSpdBuff: true }))
    expect(updraft.stats.SPD - base.stats.SPD).toBeCloseTo(0.24 * kernel.basicStats(unit(), build).baseSPD, 3)
    expect(answer(request({}, 0, { uptrendElationBuff: true })).stats.ELATION! - base.stats.ELATION!).toBeCloseTo(0.4, 6)
  })

  it('a one-enemy battle prices Skill, Ultimate and both Elation Skills as Fribbels does', () => {
    const { battle, me, damage, sent, spy } = solo(0)
    battle.elation.gainCertifiedBanger('av', 40)
    const check = (label: string, act: () => void, ability: string, as: ConditionalValues = {}) => {
      damage.length = 0
      sent.length = 0
      const s = spy()
      act()
      s.mockRestore()
      const first = sent[0]!
      const attacker = { ...first.attacker, characterConditionals: { ...first.attacker.characterConditionals, ...as } }
      const expected = hits({ ...first, attacker }, ability).reduce((n, h) => n + h.damage, 0)
      // Weakness Break DMG the hits set off is not the ability's own.
      const total = damage.filter((h) => h.ability === ability).reduce((n, h) => n + h.damage, 0)
      console.log(`${label}: battle ${total.toFixed(0)}, Fribbels ${expected.toFixed(0)}`)
      expect(total).toBeGreaterThan(0)
      expect(total / expected).toBeCloseTo(1, 6)
    }
    check('Skill', () => me.instance.actions.skill!.use(), 'SKILL')
    battle.party.setEnergy('av', 130)
    check('Ultimate', () => me.instance.actions.ultimate!.use(), 'ULT')
    // Skill 4 and Ultimate 8 Fervor: the Talent has used "Cheers!" once, so an Instant gives "All In!".
    check('Cheers!', () => me.instance.elationSkill!.use({ punchline: 20, instant: false, dealt: () => 0 }), 'ELATION_SKILL')
    // "All In!" consumes the Fervor before its damage, so the request says 0 while the kit's extra bounces use what was held.
    // The runner prices per 100%, so Fribbels' own number is the same request with the Fervor held.
    const held = Number(me.instance.quantities!.fervor!())
    check('All In!', () => me.instance.elationSkill!.use({ punchline: 20, instant: true, dealt: () => 0 }), 'ELATION_SKILL', { fervorStacks: held })
    const last = sent.at(-1)!
    expect(last.attacker.characterConditionals).toMatchObject({ enhancedElationSkill: true })
    expect(last.attacker.lightConeConditionals).toMatchObject({ updraftSpdBuff: true })
    expect(last.setConditionals).toHaveProperty([MAGICAL_GIRL])
  })

  it('has the same SPD on the timeline as in the kernel, with the Ultimate and Updraft up', () => {
    const { battle, me, sent, spy } = solo(0)
    battle.party.setEnergy('av', 130)
    me.instance.actions.ultimate!.use()
    // The Talent did not fire (8 Fervor), so this Elation Skill is the first to give Updraft; its request has both buffs.
    const s = spy()
    me.instance.elationSkill!.use({ punchline: 20, instant: false, dealt: () => 0 })
    s.mockRestore()
    expect(sent[0]!.attacker.lightConeConditionals).toMatchObject({ updraftSpdBuff: true })
    expect(answer(sent[0]!).stats.SPD).toBeCloseTo(battle.timeline.spd('av'), 3)
  })

  it('as a teammate: the CRIT DMG and E4 switches reach the attacker, and a locked trace B2 takes the team Elation back', () => {
    const attacker: KernelUnit = { characterId: '1501', lightConeId: '23053', eidolon: 0, superimposition: 1 }
    const run = (c: ConditionalValues, injected: DamageRequest['injectedBuffs'] = []) =>
      answer({ attacker, build, teammates: [{ ...unit(4), characterConditionals: c }], injectedBuffs: injected })
    const off = run({ traceCdBuff: false, e4DefPen: false })
    expect(run({ traceCdBuff: true, e4DefPen: false }).stats.CD - off.stats.CD).toBeCloseTo(0.48, 6)
    expect(run({ traceCdBuff: false, e4DefPen: true }).damage.BASIC).toBeGreaterThan(off.damage.BASIC!)
    const locked = run({ traceCdBuff: false, e4DefPen: false }, [{ stat: 'ELATION', value: -0.2, target: 'team' }])
    expect(off.stats.ELATION! - locked.stats.ELATION!).toBeCloseTo(0.2, 6)
  })

  it('accepts the negative buffs for locked Traces B2 and B3', () => {
    const base = answer(request())
    const r = answer({ ...request(), injectedBuffs: [{ stat: 'CRIT_DMG', value: -0.48, target: 'self' }] })
    expect(base.stats.CD - r.stats.CD).toBeCloseTo(0.48, 6)
  })

  it('the draft standard build loads, reaches its SPD target and runs', () => {
    const file = loadStandardBuild('1513', 0)
    const resolved = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit(), b).SPD })
    const stats = kernel.basicStats(unit(), resolved.build)
    expect(stats.SPD).toBeGreaterThanOrEqual(Number(file.spdTarget.value))
    console.log(`standard build: base SPD ${stats.baseSPD}, SPD ${stats.SPD.toFixed(2)}, rolls ${JSON.stringify(resolved.build.substatRolls)}, CR ${stats.CR.toFixed(3)}, CD ${stats.CD.toFixed(3)}, ELATION ${stats.ELATION?.toFixed(3)}`)
    const { me, damage } = solo(0, resolved.build)
    me.instance.actions.skill!.use()
    expect(damage.length).toBeGreaterThan(0)
  })
})
