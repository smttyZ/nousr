import { describe, expect, it } from 'vitest'
import { Battle, CYRENE_KERNEL_ID, type MemberSetup } from '../battle/battle'
import { battleOf, noBuild, noCone } from '../equipment/setTestKit'
import type { EngineEvents } from '../engine'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import {
  CHARGE_CAP,
  Cerydra,
  cerydraScalings,
  MERIT_MODIFIER,
  PEERAGE_MODIFIER,
  SPD_MODIFIER,
} from './cerydra'
import type { Kit } from './kit'

/** Per 100% of the multiple every hit is 1,000. Cerydra's ATK is 3,000, plus whatever ATK was injected on her. */
const kernel: DamageKernel = {
  actionDamage(request: DamageRequest) {
    const injected = (request.injectedBuffs ?? []).filter((b) => b.stat === 'ATK' && b.target === 'self').reduce((n, b) => n + b.value, 0)
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult(
      { BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 500 * h.multiple, scaling: h.multiple })) }) },
      { ATK: 3000 + injected, DEF: 0, HP: 1, SPD: 100, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 },
    )
  },
}

/** An ally with a Basic ATK, a Skill on the enemy (`skill`), a Skill on an ally (`support`), an Ultimate and a follow-up. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, kind: EngineEvents['actionUsed']['kind'], attack: boolean) => () =>
      battle.performAction(self.key, name, kind, () => {
        if (attack) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic', 'basic', true) },
        skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => {
          battle.spendSkillPoints(1)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }) },
        support: { kind: 'skill', canUse: () => true, use: act('support', 'skill', false) },
        ultimate: { kind: 'ultimate', canUse: () => false, use: act('ultimate', 'ultimate', true) },
        followUp: { kind: 'basic', canUse: () => true, use: act('followUp', 'followUp', true) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0, baseSpd = 100): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: noCone, sets: [] },
})

interface Options {
  eidolon?: number
  levels?: LevelView
  /** Cerydra's place in the team. */
  first?: 'cer' | 'a'
  policy?: Rule[]
  cycles?: number
  cerSpd?: number
  cyrene?: boolean
}

function setup(options: Options = {}) {
  const e = options.eidolon ?? 0
  const cer: MemberSetup = { ...member('cer', Cerydra, '1412', e, options.cerSpd ?? 100), ...(options.levels && { levels: options.levels }) }
  const a = member('a', Ally, 'ally', 0, 90)
  const b = member('b', Ally, 'ally', 0, 80)
  const members = options.first === 'cer' ? [cer, a, b] : [a, cer, b]
  if (options.cyrene) members.push(member('cy', Ally, CYRENE_KERNEL_ID, 0, 50))
  const policy = options.policy ?? members.map((m): Rule => ({ unit: m.key, use: 'basic', when: [] }))
  const battle: Battle = battleOf(members, policy, kernel, {
    start: { energy: 0, skillPoints: 5, techniques: false },
    enemyCount: 3,
    cycles: options.cycles ?? 1,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const cerydra = battle.member('cer').instance
  const q = (name: string) => cerydra.quantities![name]!()
  const act = (who: string, what: string, target?: string) => battle.member(who).instance.actions[what]!.use(target)
  const skill = (target: string) => {
    battle.gainSkillPoints(1)
    act('cer', 'skill', target)
  }
  const ult = () => {
    battle.party.setEnergy('cer', 130)
    act('cer', 'ultimate')
  }
  const attackerState = () => cerydra.attackerState(battle.primary)
  const teammate = (who: string) => cerydra.teammateState(battle.member(who), battle.primary)
  const cond = (who: string) => teammate(who).characterConditionals!
  const energy = () => battle.party.get('cer').energy
  return { battle, dealt, q, act, skill, ult, attackerState, teammate, cond, energy }
}

const injected = (list: InjectedBuff[] | undefined, stat: string) => (list ?? []).filter((x) => x.stat === stat).map((x) => x.value)

describe('Basic ATK', () => {
  it('gives 1 Skill Point, 20 energy and 100% (110% at E3)', () => {
    for (const [eidolon, scaling] of [[0, 1], [3, 1.1]] as const) {
      const t = setup({ eidolon })
      t.battle.spendSkillPoints(2)
      t.act('cer', 'basic')
      expect(t.battle.skillPoints).toBe(4)
      expect(t.energy()).toBe(20)
      expect(t.dealt[0]!.scaling).toBeCloseTo(scaling)
      expect(t.dealt).toHaveLength(1)
    }
  })
})

describe('Skill and Military Merit', () => {
  it('costs 1 Skill Point, gives 30 energy, 1 Charge and Merit to the target only', () => {
    const t = setup()
    t.act('cer', 'skill', 'a')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBe(30)
    expect(t.q('charge')).toBe(1)
    expect(t.battle.timeline.modifiers.has('a', MERIT_MODIFIER)).toBe(true)
    expect(t.cond('a').militaryMerit).toBe(true)
    expect(t.cond('b').militaryMerit).toBe(false)
    expect(t.cond('a').teammateATKValue).toBeCloseTo(3000)
    expect(t.cond('b').teammateATKValue).toBe(0)
  })

  it('moving Merit resets Charge to 0 first, and using it again on the holder adds', () => {
    const t = setup()
    t.skill('a')
    t.skill('a')
    t.skill('a')
    expect(t.q('charge')).toBe(3)
    t.skill('b')
    expect(t.q('charge')).toBe(1)
    expect(t.battle.timeline.modifiers.has('a', MERIT_MODIFIER)).toBe(false)
    expect(t.cond('a').militaryMerit).toBe(false)
    expect(t.cond('b').militaryMerit).toBe(true)
  })

  it('needs an ally character as its target', () => {
    const t = setup()
    expect(() => t.act('cer', 'skill')).toThrow(/needs a target/)
    expect(() => t.act('cer', 'skill', t.battle.primary)).toThrow(/not an ally character/)
  })

  it('counts 1 Charge for the holder Basic ATK or Skill, not for others, follow-ups or Ultimates', () => {
    const t = setup()
    t.skill('a')
    t.act('a', 'basic')
    t.act('a', 'support')
    t.act('a', 'skill')
    expect(t.q('charge')).toBe(4)
    t.act('a', 'followUp')
    t.act('b', 'basic')
    expect(t.q('charge')).toBe(4)
  })
})

describe('Peerage and Coup de Main', () => {
  const toFive = () => {
    const t = setup()
    t.skill('a')
    for (let i = 0; i < 4; i++) t.act('a', 'basic')
    return t
  }

  it('upgrades at 6 Charge, after the action that brought it', () => {
    const t = toFive()
    expect(t.q('peerage')).toBe(false)
    const during: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => { if (d.attacker === 'a') during.push(t.cond('a').peerage) })
    t.act('a', 'skill')
    expect(during).toEqual([false])
    expect(t.q('charge')).toBe(6)
    expect(t.q('peerage')).toBe(true)
    expect(t.cond('a').peerage).toBe(true)
    expect(t.cond('b').peerage).toBe(false)
    expect(t.q('coup_de_main_skipped')).toBe(0)
  })

  it('a Skill on enemies keeps Peerage for its damage, then consumes 6 Charge and gives none', () => {
    const t = toFive()
    t.act('a', 'basic')
    t.act('a', 'basic')
    expect(t.q('charge')).toBe(7)
    const during: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => { if (d.attacker === 'a') during.push(t.cond('a').peerage) })
    t.act('a', 'skill')
    expect(during).toEqual([true])
    expect(t.q('charge')).toBe(1)
    expect(t.q('peerage')).toBe(false)
    expect(t.cond('a').militaryMerit).toBe(true)
    expect(t.q('coup_de_main_skipped')).toBe(1)
  })

  /** `a` holds Peerage and takes its first turn of a real battle with `use`. */
  const turnOfA = (use: string) => {
    const t = setup({ policy: [{ unit: 'cer', use: 'basic', when: [] }, { unit: 'a', use, when: [] }, { unit: 'b', use: 'basic', when: [] }] as never, cerSpd: 10 })
    t.skill('a')
    t.ult()
    t.ult()
    t.ult()
    expect([t.q('charge'), t.q('peerage')]).toEqual([7, true])
    const log: unknown[][] = []
    const stop = new Error('turn over')
    t.dealt.length = 0
    const points: number[] = []
    t.battle.timeline.bus.on('skillPointsChanged', (e) => points.push(e.amount))
    t.battle.timeline.bus.on('actionStarted', ({ actor, action }) => { if (actor === 'a') log.push([action, t.q('peerage'), t.q('charge')]) })
    // A reaction of the holder's own to its Skill must not start the copy early.
    let reacted = false
    t.battle.timeline.bus.on('actionUsed', ({ actor, kind }) => {
      if (actor !== 'a' || kind !== 'skill' || reacted) return
      reacted = true
      t.act('a', 'followUp')
    })
    t.battle.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === 'a') throw stop })
    expect(() => t.battle.run()).toThrow(stop)
    return { ...t, log, points }
  }

  it("Coup de Main uses the holder's Skill twice with Peerage, the second time free, then spends 6 Charge", () => {
    const t = turnOfA('skill')
    expect(t.log).toEqual([['skill', true, 7], ['followUp', true, 7], ['skill', true, 7]])
    expect(t.points.filter((n) => n < 0)).toEqual([-1])
    expect([t.q('charge'), t.q('peerage'), t.q('coup_de_main_skipped')]).toEqual([1, false, 0])
    // Three attacks, three Additional DMG.
    expect(t.dealt.filter((d) => d.ability === 'EXTRA')).toHaveLength(3)
  })

  it('is not started by a Basic ATK or a Skill that reaches no enemy', () => {
    for (const use of ['basic', 'support']) {
      const t = turnOfA(use)
      expect(t.log.filter(([action]) => action === use)).toHaveLength(1)
      expect([t.q('charge'), t.q('peerage')]).toEqual([8, true])
    }
  })

  it('a Skill on an ally does not trigger it, and Charge stops at the cap', () => {
    const t = toFive()
    t.act('a', 'basic')
    t.act('a', 'support')
    expect(t.q('peerage')).toBe(true)
    expect(t.q('charge')).toBe(7)
    t.act('a', 'basic')
    t.act('a', 'basic')
    expect(t.q('charge')).toBe(CHARGE_CAP)
    expect(t.q('coup_de_main_skipped')).toBe(0)
  })

  it('her own Ultimate reaching 6 upgrades too', () => {
    const t = toFive()
    t.ult()
    expect(t.q('charge')).toBe(7)
    expect(t.q('peerage')).toBe(true)
  })

  it('Cyrene Ode to Law: 1 Charge after Coup de Main, and the switch for the holder only', () => {
    const t = setup({ cyrene: true })
    t.battle.setCyreneEffect('cer', true, 'cy')
    t.skill('a')
    expect(t.cond('a').cyreneSpecialEffect).toBe(true)
    expect(t.cond('b').cyreneSpecialEffect).toBe(false)
    for (let i = 0; i < 5; i++) t.act('a', 'basic')
    t.act('a', 'skill')
    expect(t.q('charge')).toBe(1)
  })
})

describe('Ultimate', () => {
  it('costs 130, gives 5 energy, 2 Charge and 240% to every enemy (259.2% at E5, +240% from E4)', () => {
    for (const [eidolon, scaling] of [[0, 2.4], [4, 4.8], [5, 4.992]] as const) {
      const t = setup({ eidolon })
      t.skill('a')
      t.dealt.length = 0
      t.ult()
      expect(t.energy()).toBe(5)
      expect(t.q('charge')).toBeGreaterThanOrEqual(3)
      expect(t.dealt).toHaveLength(3)
      for (const d of t.dealt) expect(d.scaling).toBeCloseTo(scaling)
    }
  })

  it('with no holder gives Merit to the first character first, herself included', () => {
    const t = setup()
    t.ult()
    expect(t.battle.timeline.modifiers.has('a', MERIT_MODIFIER)).toBe(true)
    expect(t.q('charge')).toBe(2)
    const own = setup({ first: 'cer' })
    own.ult()
    expect(own.battle.timeline.modifiers.has('cer', MERIT_MODIFIER)).toBe(true)
  })

  it('leaves an existing holder alone', () => {
    const t = setup()
    t.skill('b')
    t.ult()
    expect(t.battle.timeline.modifiers.has('a', MERIT_MODIFIER)).toBe(false)
    expect(t.cond('b').militaryMerit).toBe(true)
    expect(t.q('charge')).toBe(3)
  })

  it('the holder Ultimate gives 1 Charge once per battle (B2)', () => {
    const t = setup()
    t.skill('a')
    t.act('a', 'ultimate')
    expect(t.q('charge')).toBe(2)
    t.act('a', 'ultimate')
    expect(t.q('charge')).toBe(2)
  })

  it('the B2 Charge is not spent while Charge is at its cap', () => {
    const t = setup()
    t.skill('a')
    for (let i = 0; i < 5; i++) t.act('a', 'basic')
    t.act('a', 'basic')
    t.act('a', 'basic')
    expect(t.q('charge')).toBe(8)
    t.act('a', 'ultimate')
    t.act('a', 'skill') // Coup de Main: 8 - 6
    t.act('a', 'ultimate')
    expect(t.q('charge')).toBe(3)
  })
})

describe('Charge cap', () => {
  it('stops at 8', () => {
    const t = setup()
    t.skill('a')
    for (let i = 0; i < 12; i++) t.act('a', 'basic')
    expect(CHARGE_CAP).toBe(8)
    expect(t.q('charge')).toBe(8)
  })
})

describe('Talent Additional DMG', () => {
  const extra = (t: ReturnType<typeof setup>) => t.dealt.filter((d) => d.ability === 'EXTRA')

  it('60% of her ATK after each attack of the holder (66% at E5, +300% at E6), up to 20 times, reset by her Ultimate', () => {
    for (const [eidolon, multiple] of [[0, 0.6], [5, 0.66], [6, 3.66]] as const) {
      const t = setup({ eidolon })
      t.skill('a')
      t.act('a', 'support')
      t.act('b', 'basic')
      expect(extra(t)).toEqual([])
      expect(t.q('talent_triggers_left')).toBe(20)
      t.act('a', 'followUp')
      expect(extra(t).map((d) => [d.attacker, d.enemy])).toEqual([['cer', t.battle.primary]])
      expect(extra(t)[0]!.scaling).toBeCloseTo(multiple, 9)
      for (let i = 0; i < 22; i++) t.act('a', 'followUp')
      expect(t.q('talent_triggers_left')).toBe(0)
      expect(extra(t)).toHaveLength(20)
      t.ult()
      expect(t.q('talent_triggers_left')).toBe(20)
    }
  })

  it('is not an attack of hers, and does not follow a trigger', () => {
    const t = setup()
    t.skill('a')
    const flags: unknown[] = []
    t.battle.timeline.bus.on('attackResolved', ({ ability, parts }) => { if (ability === 'EXTRA') flags.push(...parts.map((x) => x.additional)) })
    t.act('a', 'followUp')
    expect(flags).toEqual([true])
    t.battle.performAction('a', 'box', 'trigger', () =>
      t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
    expect(flags).toEqual([true])
  })

  it('falls on 1 random enemy of those the attack hit', () => {
    const t = setup()
    t.skill('a')
    t.battle.performAction('a', 'x', 'followUp', () =>
      t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }))
    expect(extra(t).map((d) => Math.round(d.scaling * 1e9) / 1e9)).toEqual([0.2, 0.2, 0.2])
  })
})

describe('traces', () => {
  it('the holder Basic ATK or Skill gives her 5 energy (B3)', () => {
    const t = setup()
    t.skill('a')
    t.act('a', 'basic')
    t.act('a', 'support')
    expect(t.energy()).toBe(40)
    t.act('a', 'followUp')
    t.act('b', 'basic')
    expect(t.energy()).toBe(40)
  })

  it('her Skill gives SPD +20 to her and the holder, injected; an old holder keeps it', () => {
    const t = setup()
    const spd = (who: string) => t.battle.timeline.modifiers.get(who, SPD_MODIFIER)
    t.skill('a')
    expect(spd('cer')!.spdFlat).toBe(20)
    expect(spd('a')!.spdFlat).toBe(20)
    expect(spd('b')).toBeUndefined()
    // Fribbels' own switch would give it to the memosprite of an owner whose buffs go there first.
    expect(t.cond('a').spdBuff).toBe(false)
    expect(t.teammate('a').injectedBuffs!.filter((b) => b.stat === 'SPD')).toMatchObject([{ value: 20, target: 'attacker' }])
    expect(t.attackerState().characterConditionals!.spdBuff).toBe(true)
    t.skill('b')
    expect(t.cond('a').spdBuff).toBe(false)
    expect(injected(t.teammate('a').injectedBuffs, 'SPD')).toEqual([20])
    expect(injected(t.teammate('b').injectedBuffs, 'SPD')).toEqual([20])
  })

  it('the SPD lasts 3 turns of the holder, counted at the end of each', () => {
    // She uses her Skill once on `a`, then only Basic ATKs.
    const policy: Rule[] = [
      { unit: 'cer', use: 'skill', target: 'a', when: [{ what: 'cer.has_military_merit', is: false }] },
      { unit: 'cer', use: 'basic', when: [] },
      { unit: 'a', use: 'basic', when: [] },
      { unit: 'b', use: 'basic', when: [] },
    ]
    const t = setup({ policy, cycles: 4, cerSpd: 200 })
    const seen: boolean[] = []
    t.battle.timeline.bus.on('actionUsed', (x) => {
      if (x.actor === 'a') seen.push(t.battle.timeline.modifiers.has('a', SPD_MODIFIER))
    })
    t.battle.run()
    expect(seen.slice(0, 4)).toEqual([true, true, true, false])
  })

  it('locked traces switch their parts off', () => {
    const table = loadLevelTable('1412', 0)!
    const levels = { ...maxLevels(table, 0), majorTraces: [false, false, false] }
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.skill('a')
    t.act('a', 'basic')
    t.act('a', 'ultimate')
    expect(t.energy()).toBe(30)
    expect(t.q('charge')).toBe(2)
    expect(t.battle.timeline.modifiers.has('cer', SPD_MODIFIER)).toBe(false)
    expect(t.attackerState().characterConditionals).toMatchObject({ atkToCd: false, crBuff: false })
  })
})

describe('herself as holder', () => {
  it('injects her own Merit buffs; her ATK bonus does not feed itself', () => {
    const t = setup({ eidolon: 6 })
    t.act('cer', 'skill', 'cer')
    t.act('cer', 'basic') // +1 Skill, +1 again for the holder Basic
    expect(t.q('charge')).toBe(2)
    const state = t.attackerState()
    // E6 is E5 too: 25.2% of 3000, however often it is read.
    expect(injected(state.injectedBuffs, 'ATK')).toEqual([expect.closeTo(756)])
    expect(injected(state.injectedBuffs, 'UNCONVERTIBLE_ATK')).toEqual([expect.closeTo(756)])
    expect(injected(state.injectedBuffs, 'DEF_PEN')).toEqual([0.16])
    expect(injected(state.injectedBuffs, 'DMG_PERCENT')).toEqual([0.4])
    expect(injected(state.injectedBuffs, 'RES_PEN')).toEqual([0.2])
    // "While a teammate has Military Merit" is not true of herself.
    expect(state.characterConditionals).toMatchObject({ e2DmgBoost: false, e6Buffs: false })
  })

  it('a teammate holding it turns her E2 and E6 buffs on, and injects nothing on her', () => {
    for (const [eidolon, on2, on6] of [[0, false, false], [2, true, false], [6, true, true]] as const) {
      const t = setup({ eidolon })
      expect(t.attackerState().characterConditionals).toMatchObject({ e2DmgBoost: false, e6Buffs: false })
      t.skill('a')
      expect(t.attackerState().characterConditionals).toMatchObject({ e2DmgBoost: on2, e6Buffs: on6, e4UltDmg: eidolon >= 4 })
      expect(t.attackerState().injectedBuffs).toBeUndefined()
    }
  })
})

describe('eidolons and levels', () => {
  it('E1 gives the Skill target 2 energy, not scaled', () => {
    for (const [eidolon, energy] of [[0, 0], [1, 2]] as const) {
      const t = setup({ eidolon })
      t.skill('a')
      expect(t.battle.party.get('a').energy).toBe(energy)
    }
  })

  it('passes the eidolon switches to a teammate', () => {
    const at0 = setup()
    at0.skill('a')
    expect(at0.cond('a')).toMatchObject({ e1DefPen: false, e2DmgBoost: false, e6Buffs: false })
    const at6 = setup({ eidolon: 6 })
    at6.skill('a')
    expect(at6.cond('a')).toMatchObject({ e1DefPen: true, e2DmgBoost: true, e6Buffs: true })
  })

  it('scalings by eidolon', () => {
    expect(cerydraScalings(2)).toEqual({ basic: 1, skillCd: 0.72, skillResPen: 0.1, ult: 2.4, talentAtkShare: 0.24, additional: 0.6 })
    expect(cerydraScalings(3)).toMatchObject({ basic: 1.1, skillCd: 0.792, skillResPen: 0.104, ult: 2.4 })
    expect(cerydraScalings(5)).toMatchObject({ ult: 2.592, talentAtkShare: 0.252, additional: 0.66 })
  })

  it('levels below maximum: the multiples, the ATK share and the Peerage buffs', () => {
    const table = loadLevelTable('1412', 0)!
    const max = maxLevels(table, 0)
    const levels = new LevelView(table, { ...max, abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } }, 0)
    const t = setup({ levels })
    t.act('cer', 'basic')
    expect(t.dealt[0]!.scaling).toBeCloseTo(0.5)
    t.skill('a')
    // Talent level 1 is 18% where Fribbels applies 24%: the slider gets 3000 x 0.75.
    expect(t.cond('a').teammateATKValue).toBeCloseTo(2250)
    for (let i = 0; i < 5; i++) t.act('a', 'basic')
    const buffs = t.teammate('a').injectedBuffs!
    expect(buffs.map((x) => [x.stat, x.damageType])).toEqual([['CRIT_DMG', 'SKILL'], ['RES_PEN', 'SKILL'], ['SPD', undefined]])
    expect(buffs[0]!.value).toBeCloseTo(0.36 - 0.72)
    expect(buffs[1]!.value).toBeCloseTo(0.08 - 0.1)
    t.dealt.length = 0
    t.ult()
    expect(t.dealt[0]!.scaling).toBeCloseTo(1.44)
  })
})

describe('Technique and downed characters', () => {
  it('uses the Skill on the first character for free at the start, only with techniques on', () => {
    const on = setup()
    on.battle.member('cer').instance.onBattleStart!({ techniques: true })
    expect(on.battle.skillPoints).toBe(5)
    expect(on.q('charge')).toBe(1)
    expect(on.cond('a').militaryMerit).toBe(true)
    expect(on.energy()).toBe(30)
    const off = setup()
    off.battle.member('cer').instance.onBattleStart!({ techniques: false })
    expect(off.q('has_military_merit')).toBe(false)
  })

  it('the holder or Cerydra going down ends Merit and resets Charge', () => {
    for (const downed of ['a', 'cer']) {
      const t = setup()
      t.skill('a')
      for (let i = 0; i < 5; i++) t.act('a', 'basic')
      t.battle.timeline.bus.emit('unitDowned', { unit: downed, at: 0 })
      expect(t.q('has_military_merit')).toBe(false)
      expect(t.q('charge')).toBe(0)
      expect(t.battle.timeline.modifiers.has('a', PEERAGE_MODIFIER)).toBe(false)
    }
  })
})
