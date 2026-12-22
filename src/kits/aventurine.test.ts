import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { FULL_BUILD, LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import {
  Aventurine,
  aventurineScalings,
  E2_RES_DOWN,
  E4_DEF,
  expectedUltimateBet,
  SHIELD_KEY,
  TECHNIQUE_DEF,
  TECHNIQUE_MODIFIER,
  UNNERVED,
} from './aventurine'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** His DEF as the fake kernel reports it, before any injected DEF. */
const DEF = 2000
/** The Skill's shield at that DEF: 24% x 2000 + 320. */
const SKILL = 800
const CAP = 1600
/** B3's shield: 7.2% x 2000 + 96. */
const TRACE = 240

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => {
    const act = (kind: 'basic' | 'followUp') => () =>
      battle.performAction(self.key, kind, kind, () =>
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic') },
        followup: { kind: 'basic', canUse: () => true, use: act('followUp') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function makeKernel(): DamageKernel {
  return {
    actionDamage(request: DamageRequest) {
      if (request.attacker.characterId !== '1304') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })
      const s = aventurineScalings(request.attacker.eidolon)
      const hits = Number(request.attacker.characterConditionals?.fuaHitsOnTarget ?? 7)
      const pct = (request.injectedBuffs ?? []).filter((b) => b.stat === 'DEF_PERCENT').reduce((n, b) => n + b.value, 0)
      const e4 = request.attacker.characterConditionals?.e4DefBuff === true ? 0.4 : 0
      const hit = (scaling: number) => [{ damage: 1000 * scaling, scaling }]
      return fakeResult(
        { BASIC: hit(s.basic), ULT: hit(s.ult), FUA: hit(s.fuaHit * hits) },
        { ATK: 0, DEF: DEF * (1 + pct + e4), HP: 3000, SPD: 0, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 },
      )
    },
  }
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 100_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  ...extra,
})

const policy: Rule[] = [
  { unit: 'av', use: 'basic', when: [] },
  { unit: 'dps', use: 'basic', when: [] },
  { unit: 'sup', use: 'basic', when: [] },
]

function setup(options: { eidolon?: number, levels?: LevelView, enemies?: number } & Partial<BattleSetup> = {}) {
  const { eidolon = 0, levels, enemies = 1, ...rest } = options
  const battle = new Battle({
    members: [
      member('dps', Ally, 'ally'),
      member('av', Aventurine, '1304', eidolon, levels ? { levels } : {}),
      member('sup', Ally, 'ally'),
    ],
    policy,
    profile,
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: makeKernel(),
    ...rest,
  })
  const actions: EngineEvents['actionUsed'][] = []
  const resolved: { ability: string, parts: EngineEvents['attackResolved']['parts'], own: Record<string, unknown>, team: Record<string, unknown> }[] = []
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  const instance = battle.member('av').instance
  const own = (enemy = 'enemy1') => instance.attackerState(enemy).characterConditionals!
  const team = (who = 'dps', enemy = 'enemy1') => instance.teammateState(battle.member(who), enemy).characterConditionals!
  battle.timeline.bus.on('attackResolved', (e) => resolved.push({ ability: e.ability, parts: e.parts, own: own(), team: team() }))
  const act = instance.actions
  const read = (name: string) => Number(instance.quantities![name]!())
  const shield = (key: string) => battle.party.shieldOf(key, SHIELD_KEY)
  let serial = 1000
  const turn = (unit: string) => ({ unit, serial: ++serial, index: 1, at: 0, cycle: 1 })
  const endTurn = (unit: string) => {
    const t = turn(unit)
    battle.timeline.modifiers.tick(t, 'turnEnd')
    battle.timeline.bus.emit('turnEnd', t)
  }
  /** One enemy turn: strike, strike, sweep, repeating. */
  const enemyTurn = () => {
    const t = turn('enemy1')
    battle.enemies.takeTurn(t)
    battle.timeline.bus.emit('turnEnd', t)
  }
  const ult = () => {
    battle.party.setEnergy('av', 110)
    act.ultimate!.use()
  }
  const followUps = () => actions.filter((a) => a.action === 'follow_up')
  return { battle, instance, act, read, shield, own, team, actions, resolved, endTurn, enemyTurn, ult, followUps, turn }
}

describe('Aventurine: numbers from the kit text', () => {
  it('multiples and shield by eidolon: E3 raises Ultimate and Basic ATK, E5 Skill and Talent', () => {
    expect(aventurineScalings(0)).toEqual({ basic: 1, ult: 2.7, unnervedCd: 0.15, skillShield: { defShare: 0.24, flat: 320 }, fuaHit: 0.25 })
    expect(aventurineScalings(3)).toEqual({ basic: 1.1, ult: 2.916, unnervedCd: 0.162, skillShield: { defShare: 0.24, flat: 320 }, fuaHit: 0.25 })
    expect(aventurineScalings(5)).toMatchObject({ skillShield: { defShare: 0.256, flat: 356 }, fuaHit: 0.275 })
    expect(Aventurine.abilityVersions).toEqual([0])
  })

  it('the Ultimate\'s 1 to 7 Blind Bet is averaged under the cap of 10', () => {
    expect(expectedUltimateBet(0)).toBeCloseTo(4)
    // Room 4: (1+2+3+4+4+4+4)/7
    expect(expectedUltimateBet(6)).toBeCloseTo(22 / 7)
    expect(expectedUltimateBet(10)).toBe(0)
  })

  it('the Technique is the expected DEF of the three outcomes', () => {
    expect(TECHNIQUE_DEF).toBeCloseTo(0.348)
  })
})

describe('Basic ATK', () => {
  it('+20 energy, +1 Skill Point, 100% DEF on hit 0, toughness 30', () => {
    const t = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    t.act.basic!.use()
    expect(t.battle.party.get('av').energy).toBeCloseTo(20)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.resolved[0]!.parts).toEqual([{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }])
  })

  it('E2: -12% RES lands before the damage, for the whole team, 3 enemy turns counted at their end', () => {
    const t = setup({ eidolon: 2 })
    t.act.basic!.use()
    expect(t.resolved[0]!.own.e2ResShred).toBe(true)
    expect(t.resolved[0]!.team.e2ResShred).toBe(true)
    t.endTurn('enemy1')
    t.endTurn('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', E2_RES_DOWN)).toBe(true)
    t.endTurn('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', E2_RES_DOWN)).toBe(false)
  })

  it('no debuff below E2', () => {
    const t = setup({ eidolon: 1 })
    t.act.basic!.use()
    expect(t.battle.timeline.modifiers.has('enemy1', E2_RES_DOWN)).toBe(false)
  })
})

describe('Fortified Wager', () => {
  it('Skill: -1 Skill Point, +30 energy, 24% DEF + 320 on everyone, stacking to 200%', () => {
    const t = setup()
    t.act.skill!.use()
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('av').energy).toBeCloseTo(30)
    expect(['dps', 'av', 'sup'].map(t.shield)).toEqual([SKILL, SKILL, SKILL])
    t.act.skill!.use()
    expect(t.shield('dps')).toBeCloseTo(CAP)
    t.act.skill!.use()
    expect(t.shield('dps')).toBeCloseTo(CAP)
  })

  it('lasts 3 of the holder\'s turns, counted at the end; a new one renews it', () => {
    const t = setup()
    t.act.skill!.use()
    t.battle.timeline.modifiers.tick(t.turn('dps'), 'turnStart')
    t.endTurn('dps')
    t.endTurn('dps')
    t.act.skill!.use()
    t.endTurn('dps')
    t.endTurn('dps')
    expect(t.shield('dps')).toBeGreaterThan(0)
    t.endTurn('dps')
    expect(t.shield('dps')).toBe(0)
    // The others' clocks did not move.
    expect(t.shield('sup')).toBeGreaterThan(0)
  })

  it('every application is announced, a capped one too', () => {
    const t = setup()
    const granted: string[] = []
    t.battle.timeline.bus.on('shieldGranted', (g) => granted.push(`${g.unit}:${g.source}`))
    t.act.skill!.use()
    t.act.skill!.use()
    t.act.skill!.use()
    expect(granted.filter((g) => g === 'dps:av')).toHaveLength(3)
  })

  it('B2: everyone starts with the Skill\'s shield; a locked B2 gives none', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    expect(['dps', 'av', 'sup'].map(t.shield)).toEqual([SKILL, SKILL, SKILL])
    const table = loadLevelTable('1304', 0)!
    const locked = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, false, true] }, 0) })
    locked.instance.onBattleStart!({ techniques: false })
    expect(locked.shield('dps')).toBe(0)
  })

  it('Technique: +34.8% DEF for 3 turns on everyone, and the opening shield has it', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: true })
    expect(t.shield('dps')).toBeCloseTo(0.24 * DEF * 1.348 + 320)
    expect(t.battle.timeline.modifiers.has('sup', TECHNIQUE_MODIFIER)).toBe(true)
    expect(t.instance.attackerState('enemy1').injectedBuffs).toContainEqual(
      { stat: 'DEF_PERCENT', value: TECHNIQUE_DEF, target: 'self', label: 'Aventurine Technique' })
    expect(t.instance.teammateState(t.battle.member('dps'), 'enemy1').injectedBuffs).toContainEqual(
      { stat: 'DEF_PERCENT', value: TECHNIQUE_DEF, target: 'team', label: 'Aventurine Technique' })
    t.endTurn('sup')
    t.endTurn('sup')
    expect(t.battle.timeline.modifiers.has('sup', TECHNIQUE_MODIFIER)).toBe(true)
    t.endTurn('sup')
    expect(t.battle.timeline.modifiers.has('sup', TECHNIQUE_MODIFIER)).toBe(false)
  })

  it('a level below maximum shields by the table (Skill Lv1: 16% DEF + 80)', () => {
    const table = loadLevelTable('1304', 0)!
    const levels = maxLevels(table, 0)
    const t = setup({ levels: new LevelView(table, { ...levels, abilities: { ...levels.abilities, skill: 1 } }, 0) })
    t.act.skill!.use()
    expect(t.shield('dps')).toBeCloseTo(0.16 * DEF + 80)
    expect(FULL_BUILD.ratio('skill', '130402', 0)).toBe(1)
  })

  it('switches: the Effect RES / E1 switch follows who holds it; E6 counts shielded teammates', () => {
    const t = setup({ eidolon: 6 })
    expect([t.own().fortifiedWagerBuff, t.team().fortifiedWagerBuff, t.own().e6ShieldStacks]).toEqual([false, false, 0])
    t.act.skill!.use()
    expect([t.own().fortifiedWagerBuff, t.team().fortifiedWagerBuff, t.own().e6ShieldStacks]).toEqual([true, true, 2])
    t.battle.party.setShield('sup', SHIELD_KEY, undefined)
    expect(t.own().e6ShieldStacks).toBe(1)
    expect(t.team('sup').fortifiedWagerBuff).toBe(false)
    // Another source's shield counts for E6, not for the Wager.
    t.battle.party.setShield('sup', 'other', 10)
    expect([t.own().e6ShieldStacks, t.team('sup').fortifiedWagerBuff]).toEqual([2, false])
  })
})

describe('Ultimate', () => {
  it('costs 110, +5 energy, 270% DEF, toughness 90; Unnerved lands before the damage and gives +4 Blind Bet', () => {
    const t = setup()
    t.ult()
    expect(t.battle.party.get('av').energy).toBeCloseTo(5)
    expect(t.resolved[0]!.parts).toEqual([{ shape: 'single', scaling: 2.7, hit: 0, toughness: 90 }])
    expect(t.resolved[0]!.own.enemyUnnervedDebuff).toBe(true)
    expect(t.resolved[0]!.team.enemyUnnervedDebuff).toBe(true)
    expect(t.read('blind_bet')).toBeCloseTo(4)
    expect(t.shield('dps')).toBe(0)
  })

  it('Unnerved lasts 3 enemy turns, counted at their end', () => {
    const t = setup()
    t.ult()
    t.endTurn('enemy1')
    t.endTurn('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', UNNERVED)).toBe(true)
    t.endTurn('enemy1')
    expect(t.own().enemyUnnervedDebuff).toBe(false)
  })

  it('can be used only with 110 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('av', 109)
    expect(t.act.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('av', 110)
    expect(t.act.ultimate!.canUse()).toBe(true)
  })

  it('E1: the Skill\'s shield on everyone afterwards', () => {
    const t = setup({ eidolon: 1 })
    t.ult()
    expect(t.shield('dps')).toBeCloseTo(SKILL)
  })

  it('below maximum Ultimate level, the difference of the Unnerved CRIT DMG is injected', () => {
    const table = loadLevelTable('1304', 0)!
    const levels = maxLevels(table, 0)
    const t = setup({ levels: new LevelView(table, { ...levels, abilities: { ...levels.abilities, ult: 1 } }, 0) })
    t.ult()
    const [buff] = t.instance.teammateState(t.battle.member('dps'), 'enemy1').injectedBuffs!
    expect([buff!.stat, buff!.target]).toEqual(['CRIT_DMG', 'team'])
    expect(buff!.value).toBeCloseTo(0.09 - 0.15)
  })
})

describe('Blind Bet and the Follow-Up ATK', () => {
  it('attacks on Wager holders: 1 per attacked ally, 2 for himself, by the chance of being the target', () => {
    const t = setup()
    t.act.skill!.use()
    // Aggro 3 / 6 / 3: a strike hits him with 0.5 and each ally with 0.25.
    t.enemyTurn()
    expect(t.read('blind_bet')).toBeCloseTo(2 * 0.5 + 0.25 + 0.25)
  })

  it('counts nothing without a Wager, and counts a Wager that the hit used up', () => {
    const t = setup()
    t.enemyTurn()
    expect(t.read('blind_bet')).toBe(0)
    t.battle.party.setShield('dps', SHIELD_KEY, 1)
    t.enemyTurn()
    expect(t.shield('dps')).toBe(0)
    expect(t.read('blind_bet')).toBeCloseTo(0.25)
  })

  it('at 7 the Follow-Up runs after the Ultimate: 7 bounces of 25%, 10 toughness and 1 energy each, 7 points used', () => {
    const t = setup()
    t.ult()
    t.battle.party.setEnergy('av', 110)
    t.act.ultimate!.use()
    // 4, then room 6: (1+2+3+4+5+6+6)/7 = 27/7.
    expect(t.actions.map((a) => a.action)).toEqual(['ultimate', 'ultimate', 'follow_up'])
    expect(t.followUps()[0]!.kind).toBe('followUp')
    expect(t.read('blind_bet')).toBeCloseTo(4 + 27 / 7 - 7)
    expect(t.resolved.at(-1)!.parts).toEqual([{ shape: 'bounce', scaling: 0.25, hits: 7, hit: 0, toughness: 10 }])
    expect(t.battle.party.get('av').energy).toBeCloseTo(5 + 7)
  })

  it('B3: the Follow-Up shields everyone for 7.2% DEF + 96, and the lowest shield once more', () => {
    const t = setup()
    t.battle.party.setShield('dps', 'other', 500)
    t.battle.party.setShield('av', 'other', 900)
    t.ult()
    t.ult()
    expect(t.followUps()).toHaveLength(1)
    // sup had no shield: it is the lowest and gets two.
    expect([t.shield('dps'), t.shield('av'), t.shield('sup')]).toEqual([TRACE, TRACE, 2 * TRACE])
  })

  it('a locked B3 gives no shield and no Blind Bet from allies\' follow-ups', () => {
    const table = loadLevelTable('1304', 0)!
    const t = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, true, false] }, 0) })
    t.battle.party.setShield('dps', SHIELD_KEY, 100)
    t.battle.member('dps').instance.actions.followup!.use()
    expect(t.read('blind_bet')).toBe(0)
    t.ult()
    t.ult()
    expect(t.followUps()).toHaveLength(1)
    expect(t.shield('sup')).toBe(0)
  })

  it('B3: a shielded teammate\'s Follow-Up gives 1, at most 3 times, until his turn starts', () => {
    const t = setup()
    const followUp = () => t.battle.member('dps').instance.actions.followup!.use()
    followUp()
    expect(t.read('blind_bet')).toBe(0)
    t.act.skill!.use()
    t.battle.member('dps').instance.actions.basic!.use()
    expect(t.read('blind_bet')).toBe(0)
    followUp()
    expect(t.read('blind_bet')).toBe(1)
    followUp()
    followUp()
    followUp()
    expect(t.read('blind_bet')).toBe(3)
    t.battle.timeline.bus.emit('turnStart', t.turn('dps'))
    followUp()
    expect(t.read('blind_bet')).toBe(3)
    t.battle.timeline.bus.emit('turnStart', t.turn('av'))
    followUp()
    expect(t.read('blind_bet')).toBe(4)
  })

  it('a Follow-Up filled by an enemy attack runs at the end of the enemy\'s turn', () => {
    const t = setup()
    t.act.skill!.use()
    t.act.skill!.use()
    // strike 1.5, strike 1.5, sweep 4 = 7
    t.enemyTurn()
    t.enemyTurn()
    expect(t.followUps()).toHaveLength(0)
    t.enemyTurn()
    expect(t.followUps()).toHaveLength(1)
    expect(t.read('blind_bet')).toBeCloseTo(0)
  })

  it('cap 10: the rest of a full count stays after the 7 are used', () => {
    const t = setup()
    t.act.skill!.use()
    t.act.skill!.use()
    t.battle.party.setShield('dps', SHIELD_KEY, 100_000)
    t.battle.party.setShield('av', SHIELD_KEY, 100_000)
    t.battle.party.setShield('sup', SHIELD_KEY, 100_000)
    // Count to 7 without ending a turn: sweeps only (4 each), two of them.
    const attack = (id: string) => {
      t.battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: id })
      for (const unit of ['dps', 'av', 'sup']) t.battle.timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack: id, hits: 1, damage: 0 })
    }
    attack('sweep')
    attack('sweep')
    attack('sweep')
    expect(t.read('blind_bet')).toBe(10)
    t.battle.timeline.bus.emit('turnEnd', t.turn('enemy1'))
    expect(t.followUps()).toHaveLength(1)
    expect(t.read('blind_bet')).toBeCloseTo(3)
  })

  it('a bounce attack counts once: the chance of being hit at least once', () => {
    const bouncy = { ...profile, attacks: undefined, pattern: [{ id: 'b', name: 'b', target: 'bounce' as const, hits: 2, multiplier: 0.1, energy: 0 }] }
    const t = setup({ profile: bouncy as never })
    t.act.skill!.use()
    t.enemyTurn()
    // 1-(1-p)^2 for p = .5 (him, counted twice), .25, .25
    expect(t.read('blind_bet')).toBeCloseTo(2 * 0.75 + 2 * (1 - 0.75 ** 2))
  })

  it('E4: DEF +40% before the Follow-Up\'s hits, 10 hits, for 2 of his turns', () => {
    const t = setup({ eidolon: 4 })
    t.ult()
    t.ult()
    const last = t.resolved.at(-1)!
    expect(last.parts).toEqual([{ shape: 'bounce', scaling: 0.25, hits: 10, hit: 0, toughness: 10 }])
    expect(last.own).toMatchObject({ e4DefBuff: true, fuaHitsOnTarget: 10 })
    t.endTurn('av')
    expect(t.battle.timeline.modifiers.has('av', E4_DEF)).toBe(true)
    t.endTurn('av')
    expect(t.battle.timeline.modifiers.has('av', E4_DEF)).toBe(false)
  })

  it('nothing is gained or used while he is downed', () => {
    const t = setup()
    t.act.skill!.use()
    t.battle.party.takeDamage('av', 1e9, 'enemy1')
    t.battle.member('dps').instance.actions.followup!.use()
    expect(t.read('blind_bet')).toBe(0)
  })

  it('a whole battle runs', () => {
    const t = setup({ policy: [{ unit: 'av', use: 'skill', when: [] }, ...policy, { unit: 'av', use: 'ultimate', when: [] }] })
    const result = t.battle.run()
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(t.followUps().length).toBeGreaterThan(0)
  })
})
