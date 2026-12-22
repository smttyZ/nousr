import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { loadLevelTable, LevelView, maxLevels } from '../levels/levels'
import { Gilgamesh, gilgameshModifierIds, gilgameshScalings } from './gilgamesh'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ids = gilgameshModifierIds('gil')

/** 1,000 damage per 100% on every ability. */
const kernel: DamageKernel = {
  actionDamage() {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: [{ damage: 100 }] })
  },
}

/** A teammate with an ordinary energy bar (or none, `maxEnergy` 0) whose Ultimate spends all of it and gives 5 back. */
const allyKit = (maxEnergy: number, characterId = 'ally'): Kit => ({
  characterId,
  path: 'Harmony',
  element: 'Lightning',
  maxEnergy,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
      },
      ultimate: {
        kind: 'ultimate',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {
          battle.party.setEnergy(self.key, 0)
          battle.party.gainEnergy(self.key, 5)
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, kit: Kit, eidolon = 0, energyRegen = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: kit.characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  energyRegen?: number
  allyEnergy?: number
  levels?: LevelView
}

function setup(options: Options = {}) {
  const { eidolon = 0, energyRegen = 0, allyEnergy = 100, levels, ...overrides } = options
  const gil = { ...member('gil', Gilgamesh, eidolon, energyRegen), ...(levels && { levels }) }
  const members = [gil, member('ally', allyKit(allyEnergy))]
  const battle = new Battle({
    members,
    policy: [],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const instance = battle.member('gil').instance
  const use = (name: string) => instance.actions[name]!.use()
  const q = (name: string) => instance.quantities![name]!()
  const me = () => battle.party.get('gil')
  let serial = 1000
  /** One turn of `unit` without the engine: turnStart, its countdown, the action, turnEnd, its countdown. */
  const turn = (unit: string, action?: () => void) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    action?.()
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const allyTurns = (n: number) => {
    for (let i = 0; i < n; i++) turn('ally')
  }
  const allyUlt = () => battle.member('ally').instance.actions.ultimate!.use()
  const pique = () => allyTurns(10)
  const ult = () => {
    battle.party.setEnergy('gil', 360)
    use('ultimate')
  }
  const state = (enemy = 'enemy2') => instance.attackerState(enemy)
  const conds = () => state().characterConditionals!
  const teamState = () => instance.teammateState(battle.member('ally'), 'enemy2')
  /** Damage booked by one action of his, per enemy. */
  const damageBy = (f: () => void) => {
    const from = dealt.length
    f()
    const out: Record<string, number> = {}
    for (const d of dealt.slice(from)) out[d.enemy] = (out[d.enemy] ?? 0) + d.damage
    return out
  }
  return { battle, dealt, instance, use, q, me, turn, allyTurns, allyUlt, pique, ult, state, conds, teamState, damageBy }
}

describe('Gilgamesh: values from the in-game text', () => {
  it('E0, E3 (Skill and Basic), E5 (Ultimate)', () => {
    const e0 = { basic: 1, skill: 2.8, skillAdjacent: 1.4, ult: 4, bounce: 1, joint: 4, jointSaber: 6, saberUlt: 2 }
    expect(gilgameshScalings(0)).toEqual(e0)
    expect(gilgameshScalings(3)).toEqual({ ...e0, basic: 1.1, skill: 3.08, skillAdjacent: 1.54 })
    expect(gilgameshScalings(5)).toEqual({ ...gilgameshScalings(3), ult: 4.4, bounce: 1.1, joint: 4.4, jointSaber: 6.6, saberUlt: 2.16 })
  })
  it('energy 360, Destruction, Lightning', () => {
    expect(Gilgamesh).toMatchObject({ characterId: '1509', maxEnergy: 360, path: 'Destruction', element: 'Lightning' })
  })
})

describe('Gilgamesh: Basic ATK, Skill and Ultimate', () => {
  it('Basic: 100% on the primary, +1 SP, +20 energy, 30 toughness', () => {
    const t = setup()
    expect(t.damageBy(() => t.use('basic'))).toEqual({ enemy2: 1000 })
    expect([t.battle.skillPoints, t.me().energy]).toEqual([4, 20])
    expect(t.battle.enemies.toughness('enemy2')).toBe(profile.toughness - 30)
  })

  it('Skill: 280% / 140%, no Skill Point, +30 energy, 60 and 30 toughness', () => {
    const t = setup()
    const damage = t.damageBy(() => t.use('skill'))
    expect(damage.enemy2).toBeCloseTo(2800, 9)
    expect([damage.enemy1, damage.enemy3]).toEqual([1400, 1400])
    expect([t.battle.skillPoints, t.me().energy]).toEqual([3, 30])
    expect(t.battle.enemies.toughness('enemy2')).toBe(profile.toughness - 60)
    expect(t.battle.enemies.toughness('enemy1')).toBe(profile.toughness - 30)
  })

  it('E2: Skill +100% on the primary and +50% on adjacent; E3 adds on top', () => {
    const e2 = setup({ eidolon: 2 })
    const at2 = e2.damageBy(() => e2.use('skill'))
    expect([at2.enemy2, at2.enemy1].map((x) => Math.round(x!))).toEqual([3800, 1900])
    const e3 = setup({ eidolon: 3 })
    const at3 = e3.damageBy(() => e3.use('skill'))
    expect([at3.enemy2, at3.enemy1].map((x) => Math.round(x!))).toEqual([4080, 2040])
  })

  it('E1: a fixed 40 energy with the Skill; the 30 scales with Energy Regeneration Rate', () => {
    const e0 = setup({ energyRegen: 0.5 })
    e0.use('skill')
    expect(e0.me().energy).toBeCloseTo(45, 9)
    const e1 = setup({ eidolon: 1, energyRegen: 0.5 })
    e1.use('skill')
    expect(e1.me().energy).toBeCloseTo(85, 9)
  })

  it('E4: Energy Regeneration Rate +20%, on top of the build', () => {
    expect(setup({ eidolon: 3 }).me().energyRegen).toBe(0)
    expect(setup({ eidolon: 4, energyRegen: 0.1 }).me().energyRegen).toBeCloseTo(0.3, 12)
  })

  it('Ultimate: needs 360, spends it, +5, 400% to all and 10 bounces of 100%, 120 + 6 per bounce toughness', () => {
    const t = setup()
    t.battle.party.setEnergy('gil', 359)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('gil', 360)
    expect(t.instance.actions.ultimate!.canUse()).toBe(true)
    const damage = t.damageBy(() => t.use('ultimate'))
    for (const enemy of ['enemy1', 'enemy2', 'enemy3']) expect(damage[enemy]).toBeCloseTo(4000 + (10 / 3) * 1000, 6)
    expect(t.me().energy).toBe(5)
    expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(profile.toughness - 140, 9)
  })

  it('E5 and E6 multiples: 440% and bounces of 190%', () => {
    const e5 = setup({ eidolon: 5 })
    expect(e5.damageBy(() => e5.ult()).enemy1).toBeCloseTo(4400 + (11 / 3) * 1000, 6)
    const e6 = setup({ eidolon: 6 })
    expect(e6.damageBy(() => e6.ult()).enemy1).toBeCloseTo(4400 + (19 / 3) * 1000, 6)
  })
})

describe('Gilgamesh: Interest (Talent)', () => {
  it('one per action of another ally, +10% SPD each; not his own, an enemy or a summon', () => {
    const t = setup()
    t.turn('gil')
    t.turn('enemy1')
    t.battle.addSummon({ id: 'ally.thing', owner: 'ally', baseSpd: 100, takeTurn: () => {} })
    t.turn('ally.thing')
    expect(t.q('interest')).toBe(0)
    t.allyTurns(2)
    expect(t.q('interest')).toBe(2)
    expect(t.battle.timeline.spd('gil')).toBeCloseTo(120, 9)
    expect(t.conds().interestSpdStacks).toBe(2)
  })

  it('a memosprite turn counts', () => {
    const t = setup()
    t.battle.addMemosprite({ id: 'ally.pet', owner: 'ally', name: 'pet', maxHp: 100, baseAggro: 4, takeTurn: () => {} })
    t.turn('ally.pet')
    expect(t.q('interest')).toBe(1)
  })

  it('an Ultimate or a Follow-Up ATK of an ally is not an action of a turn', () => {
    const t = setup({ levels: withTraces([false, true, true]) })
    t.allyUlt()
    t.battle.performAction('ally', 'fua', 'followUp', () => {})
    expect(t.q('interest')).toBe(0)
  })

  it('at 9 only Basic ATK; at 10 only the Skill, for good; the Skill clears Interest and the SPD', () => {
    const t = setup()
    const can = () => [t.instance.actions.basic!.canUse(), t.instance.actions.skill!.canUse()]
    t.allyTurns(9)
    expect([...can(), t.q('interest_piqued')]).toEqual([true, false, false])
    t.allyTurns(1)
    expect([...can(), t.q('interest_piqued')]).toEqual([false, true, true])
    t.allyTurns(12)
    expect(t.q('interest')).toBe(22)
    expect(t.battle.timeline.spd('gil')).toBeCloseTo(320, 9)
    expect(t.conds().interestSpdStacks).toBe(20)
    t.use('skill')
    expect([t.q('interest'), t.battle.timeline.spd('gil')]).toEqual([0, 100])
    expect(t.conds().interestSpdStacks).toBe(0)
    expect(can()).toEqual([false, true])
  })

  it('E2: +5 at battle start; the Technique +3', () => {
    const none = setup()
    none.instance.onBattleStart!({ techniques: false })
    expect(none.q('interest')).toBe(0)
    const e2 = setup({ eidolon: 2 })
    e2.instance.onBattleStart!({ techniques: false })
    expect(e2.q('interest')).toBe(5)
    const tech = setup({ eidolon: 2 })
    tech.instance.onBattleStart!({ techniques: true })
    expect(tech.q('interest')).toBe(8)
  })

  it('a downed Gilgamesh gains none and gives no aura', () => {
    const t = setup({ eidolon: 6 })
    t.battle.party.takeDamage('gil', 1e9, 'enemy1')
    t.allyTurns(2)
    t.allyUlt()
    expect([t.q('interest'), t.q('golden_rule'), t.q('kings_burden')]).toEqual([0, 0, false])
    expect(t.teamState().characterConditionals).toEqual({ a6TeamBuff: false, kingsAcknowledgement: false, e6ResPen: false })
  })
})

function withTraces(majorTraces: boolean[], eidolon = 0): LevelView {
  const table = loadLevelTable('1509', 0)!
  return new LevelView(table, { ...maxLevels(table, eidolon), majorTraces }, eidolon)
}

describe('Gilgamesh: B1, B2 and B3', () => {
  it('B1: a teammate Ultimate gives 2 Interest and a fixed 30% of the energy consumed (100 gives 30, not scaled)', () => {
    const t = setup({ energyRegen: 0.5 })
    t.battle.party.setEnergy('ally', 100)
    t.allyUlt()
    expect(t.q('interest')).toBe(2)
    expect(t.me().energy).toBeCloseTo(30, 9)
  })

  it('B1: energy that did not fill the teammate bar was not consumed', () => {
    const t = setup()
    t.battle.party.setEnergy('ally', 60)
    t.allyUlt()
    expect(t.me().energy).toBeCloseTo(18, 9)
  })

  it('B1: a teammate with no energy bar consumes none', () => {
    const t = setup({ allyEnergy: 0 })
    t.allyUlt()
    expect([t.q('interest'), t.me().energy]).toEqual([2, 0])
  })

  it('B1: his own Ultimate gives 2 (E2: 5 more), and nothing back', () => {
    const t = setup()
    t.ult()
    expect([t.q('interest'), t.me().energy]).toEqual([2, 5])
    const e2 = setup({ eidolon: 2 })
    e2.ult()
    expect(e2.q('interest')).toBe(7)
  })

  it('B1 locked: no Interest from Ultimates and no energy', () => {
    const t = setup({ levels: withTraces([false, true, true]) })
    t.battle.party.setEnergy('ally', 100)
    t.allyUlt()
    t.ult()
    expect([t.q('interest'), t.me().energy]).toEqual([0, 5])
  })

  it('B2: one stack per point ever gained, 6 at most, kept after the Skill', () => {
    const t = setup()
    t.allyTurns(4)
    expect(t.conds().herosHauteurStacks).toBe(4)
    t.allyTurns(8)
    expect(t.conds().herosHauteurStacks).toBe(6)
    t.use('skill')
    expect([t.q('interest'), t.conds().herosHauteurStacks]).toEqual([0, 6])
  })

  it('B2: his Ultimate is priced with the stacks it gives', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.conds().herosHauteurStacks))
    t.ult()
    expect(seen[0]).toBe(2)
  })

  it('B2 and B3 locked', () => {
    const t = setup({ levels: withTraces([true, false, false]) })
    t.allyTurns(3)
    expect([t.conds().herosHauteurStacks, t.conds().a6TeamBuff, t.teamState().characterConditionals!.a6TeamBuff]).toEqual([0, false, false])
    expect(setup().conds().a6TeamBuff).toBe(true)
  })
})

describe("Gilgamesh: King's Acknowledgement and King's Burden", () => {
  it('the Skill is priced with Acknowledgement, which lasts 3 of his turns, counted at their end', () => {
    const t = setup()
    expect(t.conds().kingsAcknowledgement).toBe(false)
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.conds().kingsAcknowledgement))
    t.use('skill')
    expect(seen[0]).toBe(true)
    t.turn('gil')
    t.turn('gil')
    t.allyTurns(3)
    t.turn('gil', () => expect(t.conds().kingsAcknowledgement).toBe(true))
    expect(t.conds().kingsAcknowledgement).toBe(false)
  })

  it('a teammate Ultimate gives Burden for 3 of his turns; his own does not', () => {
    const t = setup()
    t.ult()
    expect(t.conds().kingsBurden).toBe(false)
    t.allyUlt()
    expect(t.conds().kingsBurden).toBe(true)
    t.turn('gil')
    t.turn('gil')
    t.allyTurns(3)
    t.turn('gil', () => expect(t.conds().kingsBurden).toBe(true))
    expect(t.conds().kingsBurden).toBe(false)
  })

  it('both durations count down at the end of a turn', () => {
    const t = setup()
    t.use('skill')
    t.allyUlt()
    for (const id of [ids.acknowledgement, ids.burden]) expect(t.battle.timeline.modifiers.get('gil', id)!.duration!.tick).toBe('turnEnd')
  })

  it("E1: the DEF ignore reaches teammates; the kernel's switch says so from E0, its own rule gates it", () => {
    const t = setup({ eidolon: 1 })
    expect(t.teamState().characterConditionals!.kingsAcknowledgement).toBe(false)
    t.use('skill')
    expect(t.teamState().characterConditionals!.kingsAcknowledgement).toBe(true)
  })
})

describe('Gilgamesh: E6', () => {
  it('RES PEN for the team, taken off the memosprite abilities', () => {
    const t = setup({ eidolon: 6 })
    expect(t.teamState().characterConditionals!.e6ResPen).toBe(true)
    expect(t.teamState().injectedBuffs).toEqual([])
    expect(setup({ eidolon: 5 }).conds().e6ResPen).toBe(false)
    t.battle.addMemosprite({ id: 'ally.pet', owner: 'ally', name: 'pet', maxHp: 100, baseAggro: 4, takeTurn: () => {} })
    expect(t.teamState().injectedBuffs!.map((b) => [b.stat, b.value, b.target, b.abilityKind])).toEqual([
      ['RES_PEN', -0.2, 'team', 'MEMO_SKILL'],
      ['RES_PEN', -0.2, 'team', 'MEMO_TALENT'],
    ])
  })

  it('Golden Rule: 1 per teammate Ultimate, 3 at most, on the Ultimate and then spent', () => {
    const t = setup({ eidolon: 6 })
    t.allyUlt()
    expect(t.q('golden_rule')).toBe(1)
    for (let i = 0; i < 4; i++) t.allyUlt()
    expect(t.q('golden_rule')).toBe(3)
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.conds().goldenRuleStacks))
    t.ult()
    expect(seen[0]).toBe(3)
    expect([t.q('golden_rule'), t.conds().goldenRuleStacks]).toEqual([0, 0])
    const e5 = setup({ eidolon: 5 })
    e5.allyUlt()
    expect(e5.q('golden_rule')).toBe(0)
  })
})

describe('Gilgamesh: ability levels', () => {
  const table = loadLevelTable('1509', 0)!
  const low = new LevelView(table, { ...maxLevels(table, 0), abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } }, 0)

  it('multiples follow the level', () => {
    const t = setup({ levels: low })
    expect(t.damageBy(() => t.use('basic')).enemy2).toBeCloseTo(500, 6)
    const skill = t.damageBy(() => t.use('skill'))
    expect([skill.enemy2, skill.enemy1].map((x) => Math.round(x!))).toEqual([1400, 700])
    expect(t.damageBy(() => t.ult()).enemy1).toBeCloseTo(2000 + (5 / 3) * 1000, 6)
  })

  it('DEF ignore and Burden are corrected; at E1 the DEF correction reaches teammates', () => {
    const t = setup({ levels: low })
    expect(t.state().injectedBuffs).toEqual([])
    t.use('skill')
    t.allyUlt()
    const [def, burden] = t.state().injectedBuffs!
    expect([def!.stat, def!.target, burden!.stat, burden!.damageType]).toEqual(['DEF_PEN', 'self', 'DMG_PERCENT', 'ULT'])
    expect(def!.value).toBeCloseTo(0.15 - 0.3, 12)
    expect(burden!.value).toBeCloseTo(0.2 - 0.4, 12)
    expect(t.teamState().injectedBuffs).toEqual([])
    const e1 = setup({ eidolon: 1, levels: new LevelView(table, { ...low.levels!, majorTraces: [true, true, true] }, 1) })
    e1.use('skill')
    expect(e1.teamState().injectedBuffs!.map((b) => [b.stat, b.target])).toEqual([['DEF_PEN', 'team']])
  })
})

describe('Gilgamesh with Saber: "I Grant You Permission To Strike"', () => {
  const withSaber = (eidolon = 0) => {
    const unique: DamageKernel = {
      actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 1000, scaling: 1 }], UNIQUE: [{ damage: 1000, scaling: 1 }] }),
    }
    const t = setup({
      eidolon,
      kernel: unique,
      members: [member('gil', Gilgamesh, eidolon), member('saber', allyKit(360, '1014')), member('ally', allyKit(100))],
    })
    const saber = t.battle.member('saber').instance.actions
    const attacks: string[] = []
    t.battle.timeline.bus.on('actionUsed', ({ actor, action }) => attacks.push(`${actor}.${action}`))
    const boost = () => t.instance.teammateState(t.battle.member('saber'), 'enemy2').injectedBuffs!.filter((b) => b.stat === 'FINAL_DMG')
    return { ...t, saber, attacks, boost }
  }

  it('the 8th attack of the two sets it off: 400% and 600% to all, 3 Interest, 120 energy for her, and the tally restarts', () => {
    const t = withSaber()
    for (let i = 0; i < 4; i++) t.use('basic')
    for (let i = 0; i < 3; i++) t.saber.basic!.use()
    // Others do not count.
    t.battle.member('ally').instance.actions.basic!.use()
    expect([t.q('attack_tally'), t.attacks.includes('gil.joint_attack')]).toEqual([7, false])
    t.battle.party.setEnergy('gil', 0)
    const from = t.dealt.length
    t.saber.basic!.use()
    const joint = t.dealt.slice(from).filter((d) => d.ability === 'UNIQUE')
    const by = (who: string) => joint.filter((d) => d.attacker === who).map((d) => [d.enemy, Math.round(d.damage)])
    expect(by('gil')).toEqual([['enemy1', 4000], ['enemy2', 4000], ['enemy3', 4000]])
    expect(by('saber')).toEqual([['enemy1', 6000], ['enemy2', 6000], ['enemy3', 6000]])
    expect([t.q('attack_tally'), t.q('interest'), t.me().energy, t.battle.party.get('saber').energy]).toEqual([0, 3, 10, 120])
    expect(t.attacks.filter((a) => a === 'gil.joint_attack')).toHaveLength(1)
  })

  it('E5: 440%, 660%, and her Ultimate 216%', () => {
    expect(gilgameshScalings(5)).toMatchObject({ joint: 4.4, jointSaber: 6.6, saberUlt: 2.16 })
    const t = withSaber(5)
    for (let i = 0; i < 8; i++) t.use('basic')
    expect(t.boost().map((b) => [b.damageType, Number(b.value.toFixed(9))])).toEqual([['ULT', 1.16]])
  })

  it('her next Ultimate deals 200%, once, and only hers', () => {
    const t = withSaber()
    expect(t.boost()).toEqual([])
    for (let i = 0; i < 8; i++) t.saber.basic!.use()
    expect(t.boost().map((b) => [b.damageType, b.value])).toEqual([['ULT', 1]])
    expect(t.teamState().injectedBuffs).toEqual([])
    t.saber.basic!.use()
    expect(t.boost()).toHaveLength(1)
    t.saber.ultimate!.use()
    expect(t.boost()).toEqual([])
  })

  it('does not happen with either of them downed', () => {
    for (const who of ['gil', 'saber']) {
      const t = withSaber()
      for (let i = 0; i < 7; i++) t.saber.basic!.use()
      t.battle.party.takeDamage(who, 1e9, 'test')
      expect(t.battle.party.get(who).downed).toBe(true)
      t.battle.attack({ attacker: 'saber', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
      t.battle.member('ally').instance.actions.basic!.use()
      expect(t.attacks).not.toContain('gil.joint_attack')
    }
  })

  it('without her there is no tally', () => {
    const t = setup()
    for (let i = 0; i < 9; i++) t.use('basic')
    expect(t.q('attack_tally')).toBe(0)
  })
})

describe('Gilgamesh in a run', () => {
  it('takes Basic ATKs until Interest is 10, then Skills', () => {
    const t = setup({
      policy: [
        { unit: 'gil', use: 'skill', when: [] },
        { unit: 'gil', use: 'basic', when: [] },
        { unit: 'ally', use: 'basic', when: [] },
      ],
      cycles: 15,
    })
    const result = t.battle.run()
    const mine = result.actions.filter((a) => a.actor === 'gil').map((a) => a.action)
    const first = mine.indexOf('skill')
    expect(first).toBeGreaterThan(0)
    expect(mine.slice(0, first).every((a) => a === 'basic')).toBe(true)
    expect(mine.slice(first).every((a) => a === 'skill')).toBe(true)
  })
})
