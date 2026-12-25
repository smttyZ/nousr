import { describe, expect, it } from 'vitest'
import { Battle, type MemberSetup } from '../battle/battle'
import { AHA, AHA_BASE_SPD } from '../battle/elation'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import {
  ASCEND_SPD_MODIFIER,
  AventurineWaveflair,
  aventurineWaveflairScalings,
  CD_MODIFIER,
  E4_MODIFIER,
  SPD_MODIFIER,
} from './aventurineWaveflair'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Every hit is 1,000 damage per 100%; the Elation hits of the Skill and Ultimate are 2,000, so they can be told apart. */
const kernel: DamageKernel = {
  actionDamage: () =>
    fakeResult({
      BASIC: [{ damage: 1000, scaling: 1 }],
      SKILL: [{ damage: 1000, scaling: 1 }, { damage: 2000, scaling: 1 }],
      ULT: [{ damage: 1000, scaling: 1 }, { damage: 2000, scaling: 1 }],
      ELATION_SKILL: [{ damage: 1000, scaling: 1 }],
      BREAK: [{ damage: 0 }],
    }),
}

const bystander = (id: string, path: 'Elation' | 'Harmony'): Kit => ({
  characterId: id,
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
})

interface Options {
  eidolon?: number
  enemies?: number
  /** Another character of the Elation path, so Trace B2's solo half is off. '1511' is Aeon ★ Aha. */
  elationMate?: string
  levels?: LevelView
  techniques?: boolean
}

function setup(o: Options = {}) {
  const member = (key: string, kit: Kit, eidolon: number): MemberSetup => ({
    key,
    kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
    ...(key === 'av' && o.levels !== undefined && { levels: o.levels }),
  })
  const members = [member('av', AventurineWaveflair, o.eidolon ?? 0), member('friend', bystander('friend', 'Harmony'), 0)]
  if (o.elationMate !== undefined) members.push(member('mate', bystander(o.elationMate, 'Elation'), 0))
  const battle = new Battle({
    members,
    policy: [],
    profile,
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: o.techniques ?? false },
    kernel,
  })
  const hits: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (h) => hits.push(h))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  const toughness: number[] = []
  const reduce = battle.enemies.reduceToughness.bind(battle.enemies)
  battle.enemies.reduceToughness = (enemy, amount) => {
    toughness.push(amount)
    return reduce(enemy, amount)
  }
  const me = battle.member('av')
  battle.elation.start()
  me.instance.onBattleStart?.({ techniques: o.techniques ?? false })
  const enemy = battle.primary
  const q = (name: string) => me.instance.quantities![name]!()
  const use = (name: 'basic' | 'skill' | 'ultimate') => me.instance.actions[name]!.use()
  /** An action of `actor`'s; it attacks the enemy unless `attack` is false. */
  const act = (actor = 'friend', kind: EngineEvents['actionUsed']['kind'] = 'basic', attack = true) =>
    battle.performAction(actor, kind, kind, () => {
      if (attack) battle.attack({ attacker: actor === AHA ? 'friend' : actor, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    })
  const attacks = (n: number) => {
    for (let i = 0; i < n; i++) act()
  }
  const names = () => actions.filter((a) => a.actor === 'av').map((a) => a.action)
  /** The damage of the last action called `name`. */
  const damageOf = (name: string) => actions.filter((a) => a.action === name).at(-1)!.damage
  /** An Elation Skill of his in an Aha Instant (the Instant's events included). */
  const instant = () => {
    battle.timeline.bus.emit('ahaInstantStart', { punchline: 10, extra: false })
    me.instance.elationSkill!.use({ punchline: 10, instant: true, dealt: () => 0 })
    battle.timeline.bus.emit('ahaInstantEnd', { punchline: 10, extra: false, participants: ['av'], dealt: 0 })
  }
  let serial = 0
  const tick = (unit: string, phase: 'turnStart' | 'turnEnd' = 'turnEnd') => {
    serial += 1
    battle.timeline.modifiers.tick({ unit, serial: 1000 + serial, index: serial, at: 0, cycle: 1 }, phase)
  }
  const cond = (attacker = 'av') =>
    attacker === 'av'
      ? me.instance.attackerState(enemy).characterConditionals!
      : me.instance.teammateState(battle.member(attacker), enemy).characterConditionals!
  const banger = () => battle.elation.certifiedBanger('av')
  const energy = () => battle.party.get('av').energy
  const punchline = () => battle.elation.punchline
  return { battle, me, enemy, hits, actions, toughness, q, use, act, attacks, names, damageOf, instant, tick, cond, banger, energy, punchline }
}

const has = (t: ReturnType<typeof setup>, unit: string, id: string) => t.battle.timeline.modifiers.has(unit, id)

describe('Aventurine Waveflair: values', () => {
  it('matches the 4.7.0 text at each eidolon', () => {
    expect(aventurineWaveflairScalings(0)).toEqual({
      basic: 1, skill: 2.4, ult: 4, ultSpd: 0.3, skillElation: 0.4, ultElation: 0.72, elationAoe: 0.6, elationBounce: 0.18, fervorBounce: 0.21,
    })
    expect(aventurineWaveflairScalings(3)).toEqual({
      basic: 1, skill: 2.64, ult: 4, ultSpd: 0.3, skillElation: 0.44, ultElation: 0.792, elationAoe: 0.63, elationBounce: 0.189, fervorBounce: 0.2205,
    })
    expect(aventurineWaveflairScalings(5)).toEqual({
      basic: 1.1, skill: 2.64, ult: 4.32, ultSpd: 0.336, skillElation: 0.44, ultElation: 0.792, elationAoe: 0.66, elationBounce: 0.198, fervorBounce: 0.231,
    })
  })

  it('is Participant 156 and keeps Certified Banger 3 turns, counted at their end', () => {
    const t = setup({ elationMate: '1501' })
    expect(t.me.instance.elationSkill!.order).toBe(156)
    expect(t.banger()).toBe(20)
    for (let i = 0; i < 2; i++) {
      t.tick('av', 'turnStart')
      t.tick('av')
    }
    t.tick('av', 'turnStart')
    expect(t.banger()).toBe(20)
    t.tick('av')
    expect(t.banger()).toBe(0)
  })
})

describe('Aventurine Waveflair: Basic ATK, Skill, Ultimate', () => {
  it('Basic ATK: 100%, +20 energy, +1 Skill Point, toughness 30', () => {
    const t = setup()
    t.battle.spendSkillPoints(2, 'friend')
    t.use('basic')
    expect(t.damageOf('basic')).toBeCloseTo(1000, 6)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.toughness).toEqual([30])
  })

  it('Skill: 240% to all, 40% Elation with Certified Banger, +30 energy, then 4 Punchline and 4 Fervor', () => {
    const t = setup({ enemies: 3 })
    const before = t.punchline()
    const atHit: Array<[number, unknown]> = []
    t.battle.timeline.bus.on('damageDealt', () => atHit.push([t.punchline(), t.q('fervor')]))
    t.use('skill')
    expect(t.damageOf('skill')).toBeCloseTo(3 * (2400 + 800), 6)
    expect(atHit[0]).toEqual([before, 0])
    expect(t.punchline()).toBe(before + 4)
    expect(t.q('fervor')).toBe(4)
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.toughness).toEqual([30, 30, 30])
  })

  it('has no Elation hit without Certified Banger', () => {
    const t = setup()
    for (let i = 0; i < 3; i++) t.tick('av')
    t.use('skill')
    expect(t.damageOf('skill')).toBeCloseTo(2400, 6)
    t.battle.party.setEnergy('av', 130)
    t.use('ultimate')
    expect(t.damageOf('ultimate')).toBeCloseTo(4000, 6)
    expect(t.cond()).toMatchObject({ certifiedBanger: false, certifiedBangerStacks: 0 })
  })

  it('Ultimate: costs 130, gives 5, 400% + 72%, 6 Punchline, 8 Fervor, toughness 60', () => {
    const t = setup()
    t.battle.party.setEnergy('av', 129)
    expect(t.me.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('av', 130)
    expect(t.me.instance.actions.ultimate!.canUse()).toBe(true)
    const before = t.punchline()
    t.use('ultimate')
    expect(t.damageOf('ultimate')).toBeCloseTo(4000 + 1440, 6)
    expect(t.energy()).toBe(5)
    expect(t.punchline()).toBe(before + 6)
    expect(t.q('fervor')).toBe(8)
    expect(t.toughness).toEqual([60])
  })

  it('Ultimate SPD +30% after its damage, for 4 turns counted at their end', () => {
    const t = setup()
    const during: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => during.push(t.cond().ultSpdBuff))
    t.battle.party.setEnergy('av', 130)
    t.use('ultimate')
    expect(during[0]).toBe(false)
    expect(t.battle.timeline.spd('av')).toBeCloseTo(130, 9)
    expect(t.cond().ultSpdBuff).toBe(true)
    for (let i = 0; i < 3; i++) t.tick('av')
    t.tick('av', 'turnStart')
    expect(has(t, 'av', SPD_MODIFIER)).toBe(true)
    t.tick('av')
    expect(has(t, 'av', SPD_MODIFIER)).toBe(false)
    expect(t.cond().ultSpdBuff).toBe(false)
  })
})

describe('Aventurine Waveflair: Talent', () => {
  it('gets 1 Fervor and 1 Punchline after a teammate attacks, not after its own, a trigger or an action that hits nothing', () => {
    const t = setup({ elationMate: '1501' })
    const before = t.punchline()
    t.act('friend', 'basic')
    expect([t.q('fervor'), t.punchline()]).toEqual([3, before + 1])
    t.act('friend', 'elationSkill')
    expect([t.q('fervor'), t.punchline()]).toEqual([4, before + 2])
    t.act('friend', 'trigger')
    t.act('friend', 'followUp', false)
    expect([t.q('fervor'), t.punchline()]).toEqual([4, before + 2])
    t.use('basic')
    expect([t.q('fervor'), t.punchline()]).toEqual([4, before + 2])
  })

  it('at 10 Fervor uses Cheers! after the action, with 20 Punchline, without consuming Fervor', () => {
    const t = setup({ elationMate: '1501' })
    t.use('skill')
    t.use('skill')
    expect(t.names()).toEqual(['skill', 'skill'])
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.cond().punchlineStacks))
    t.use('skill')
    expect(t.names()).toEqual(['skill', 'skill', 'skill', 'cheers'])
    expect(seen.at(-1)).toBe(20)
    expect(t.q('fervor')).toBe(12)
    expect(t.banger()).toBe(20)
  })

  it('without E1 does not trigger again until the Fervor was consumed', () => {
    const t = setup({ elationMate: '1501' })
    for (let i = 0; i < 6; i++) {
      t.battle.gainSkillPoints(1, 'friend')
      t.use('skill')
    }
    expect(t.q('fervor')).toBe(24)
    expect(t.names().filter((n) => n === 'cheers')).toHaveLength(1)
    t.instant()
    expect(t.names().at(-1)).toBe('all_in')
    expect(t.q('fervor')).toBe(0)
    for (let i = 0; i < 3; i++) t.use('skill')
    expect(t.names().filter((n) => n === 'cheers')).toHaveLength(2)
  })

  it('the Instant after a Talent use is All In!, once; before one it is Cheers!', () => {
    const t = setup({ elationMate: '1501' })
    t.instant()
    expect(t.names()).toEqual(['cheers'])
    expect(t.q('next_all_in')).toBe(false)
    for (let i = 0; i < 3; i++) t.use('skill')
    expect(t.q('next_all_in')).toBe(true)
    t.instant()
    t.instant()
    expect(t.names().slice(-2)).toEqual(['all_in', 'cheers'])
  })

  it('a use outside an Instant that is not the Talent\'s stays Cheers! while the mark is up', () => {
    const t = setup({ elationMate: '1501' })
    for (let i = 0; i < 3; i++) t.use('skill')
    t.battle.elation.useElationSkill('av', 10)
    expect(t.names().at(-1)).toBe('cheers')
    expect(t.q('next_all_in')).toBe(true)
  })

  it('a teammate attack fills it too, and the use comes after the teammate\'s action', () => {
    const t = setup({ elationMate: '1501' })
    t.use('skill')
    t.use('skill')
    // 8 Fervor; the friend's attack gives 1 (Talent) + 2 (B3).
    t.act()
    expect(t.actions.map((a) => a.action).slice(-2)).toEqual(['basic', 'cheers'])
  })

  it('triggers at exactly 10 Fervor without E1', () => {
    const t = setup({ elationMate: '1501' })
    t.use('skill')
    t.use('skill')
    // 8 Fervor; a teammate's Skill that attacks nothing gives only B3's 2.
    t.act('friend', 'skill', false)
    expect(t.q('fervor')).toBe(10)
    expect(t.names().at(-1)).toBe('cheers')
  })

  it('waits for the outermost action before the Talent\'s use', () => {
    const t = setup({ elationMate: '1501' })
    t.use('skill')
    t.use('skill')
    t.battle.performAction('friend', 'basic', 'basic', () => {
      t.act('friend', 'followUp')
    })
    expect(t.actions.map((a) => a.action).slice(-3)).toEqual(['followUp', 'basic', 'cheers'])
  })

  it('gets nothing from a summon\'s attack', () => {
    const t = setup({ elationMate: '1501' })
    const before = t.punchline()
    t.battle.timeline.bus.emit('actionUsed', {
      actor: 'friend', summon: 'thing', kind: 'followUp', action: 'x', enemiesHit: [t.enemy], damage: 0,
    } as unknown as EngineEvents['actionUsed'])
    expect([t.q('fervor'), t.punchline()]).toEqual([0, before])
  })

  it('is not used by a downed Aventurine', () => {
    const t = setup({ elationMate: '1501' })
    t.battle.party.takeDamage('av', 2e9, 'friend')
    t.attacks(20)
    expect(t.names()).toEqual([])
    expect(t.q('fervor')).toBe(0)
  })
})

describe('Aventurine Waveflair: Elation Skills', () => {
  it('Cheers!: 60% to all and 10 x 18%, toughness 15 / 10 x 10 / 15, +5 energy', () => {
    const t = setup({ elationMate: '1501' })
    t.instant()
    expect(t.damageOf('cheers')).toBeCloseTo(2400, 6)
    expect(t.energy()).toBe(5)
    expect(t.toughness).toEqual([15, ...new Array(10).fill(10), 15])
  })

  it('All In!: consumes the Fervor, one 21% hit per point with no toughness', () => {
    const t = setup({ elationMate: '1501', enemies: 2 })
    for (let i = 0; i < 3; i++) t.use('skill')
    t.toughness.length = 0
    t.instant()
    // 12 Fervor: per enemy 60% + (10 x 18% + 12 x 21%) / 2.
    expect(t.damageOf('all_in')).toBeCloseTo(2 * (600 + (1800 + 12 * 210) / 2), 6)
    expect(t.q('fervor')).toBe(0)
    // Per enemy: AoE 60 in five shares, and half of the 10 bounces of 15 (split evenly); Fervor bounces add nothing.
    const total = t.toughness.reduce((a, b) => a + b, 0)
    expect(total).toBeCloseTo(2 * 60 + 10 * 15, 6)
    expect(t.toughness.filter((x) => Math.abs(x - 12) < 1e-9)).toHaveLength(10)
  })
})

describe('Aventurine Waveflair: Eidolons', () => {
  it('E1: triggers at 10, 20 and 30, and the Fervor stops at 30', () => {
    const t = setup({ eidolon: 1, elationMate: '1501' })
    const talentUses = () => t.names().filter((n) => n === 'cheers').length
    // 3 Fervor per friend attack for the first 6 (B3), then 1.
    t.attacks(3)
    expect([t.q('fervor'), talentUses()]).toEqual([9, 0])
    t.attacks(1)
    expect([t.q('fervor'), talentUses()]).toEqual([12, 1])
    t.attacks(3)
    expect([t.q('fervor'), talentUses()]).toEqual([19, 1])
    t.attacks(1)
    expect([t.q('fervor'), talentUses()]).toEqual([20, 2])
    t.attacks(20)
    expect([t.q('fervor'), talentUses()]).toEqual([30, 3])
  })

  it('E1: after All In! the thresholds count again', () => {
    const t = setup({ eidolon: 1, elationMate: '1501' })
    t.attacks(4)
    t.instant()
    expect(t.q('fervor')).toBe(0)
    for (let i = 0; i < 3; i++) t.use('skill')
    expect(t.names().filter((n) => n === 'cheers')).toHaveLength(2)
  })

  it('E2: 4 Fervor after each Elation Skill, up to 50, triggering at 40 and 50', () => {
    const t = setup({ eidolon: 2, elationMate: '1501' })
    t.instant()
    expect(t.q('fervor')).toBe(4)
    t.attacks(60)
    expect(t.q('fervor')).toBe(50)
    expect(t.names().filter((n) => n === 'cheers')).toHaveLength(1 + 5)
  })

  it('below E2 an Elation Skill gives no Fervor', () => {
    const t = setup({ eidolon: 1, elationMate: '1501' })
    t.instant()
    expect(t.q('fervor')).toBe(0)
  })

  it('E4: the Skill gives every ally the DEF ignore before its damage, 3 turns counted at their end', () => {
    const t = setup({ eidolon: 4 })
    const atHit: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => atHit.push(t.cond().e4DefPen))
    t.use('basic')
    expect(t.cond().e4DefPen).toBe(false)
    t.use('skill')
    expect(atHit.at(-1)).toBe(true)
    expect(t.cond('friend').e4DefPen).toBe(true)
    for (let i = 0; i < 2; i++) t.tick('friend')
    t.tick('friend', 'turnStart')
    expect(has(t, 'friend', E4_MODIFIER)).toBe(true)
    t.tick('friend')
    expect(has(t, 'friend', E4_MODIFIER)).toBe(false)
    expect(has(t, 'av', E4_MODIFIER)).toBe(true)
    const low = setup({ eidolon: 3 })
    low.use('skill')
    expect(low.cond().e4DefPen).toBe(false)
  })

  it('E6: from the third Elation Skill all are All In!, and outside an Instant nothing is consumed', () => {
    const t = setup({ eidolon: 6, elationMate: '1501' })
    t.instant()
    expect(t.names()).toEqual(['cheers'])
    t.attacks(2)
    // The second use is the Talent's, still Cheers!.
    expect(t.names()).toEqual(['cheers', 'cheers'])
    const before = t.q('fervor') as number
    expect(before).toBeGreaterThanOrEqual(10)
    t.battle.elation.useElationSkill('av', 20)
    expect(t.names().at(-1)).toBe('all_in')
    expect(t.q('fervor')).toBe(before + 4)
    t.instant()
    expect(t.names().at(-1)).toBe('all_in')
    expect(t.q('fervor')).toBe(4)
    t.instant()
    expect(t.names().at(-1)).toBe('all_in')
  })

  it('E6: a Talent use inside an Aha Instant consumes', () => {
    const t = setup({ eidolon: 6, elationMate: '1501' })
    t.instant()
    t.instant()
    expect(t.q('fervor')).toBe(8)
    t.battle.timeline.bus.emit('ahaInstantStart', { punchline: 10, extra: false })
    t.act('friend', 'basic')
    expect(t.names().at(-1)).toBe('all_in')
    // Everything consumed, then E2's 4.
    expect(t.q('fervor')).toBe(4)
  })

  it('below E6 the third Elation Skill is not upgraded by count', () => {
    const t = setup({ eidolon: 5, elationMate: '1501' })
    for (let i = 0; i < 3; i++) t.instant()
    // The fourth is the Talent's: E2's 4 per use reaches 12.
    expect(t.names()).toEqual(['cheers', 'cheers', 'cheers', 'cheers'])
  })
})

describe('Aventurine Waveflair: Trace B3', () => {
  it('gives itself nothing until a teammate acts, then every ally CRIT DMG and him 2 Fervor', () => {
    const t = setup({ elationMate: '1501' })
    expect(t.cond().traceCdBuff).toBe(false)
    expect(t.cond('friend').traceCdBuff).toBe(false)
    // A Skill with no attack counts; it gives no Talent Fervor.
    t.act('friend', 'skill', false)
    expect([t.q('fervor'), t.q('cd_triggers')]).toEqual([2, 1])
    expect(t.cond().traceCdBuff).toBe(true)
    expect(t.cond('friend').traceCdBuff).toBe(true)
    expect(t.cond('mate').traceCdBuff).toBe(true)
  })

  it('counts Basic, Skill, Ultimate and Follow-Up, not Elation Skills, triggers or his own', () => {
    const t = setup({ elationMate: '1501' })
    for (const kind of ['basic', 'skill', 'ultimate', 'followUp'] as const) t.act('friend', kind)
    expect(t.q('cd_triggers')).toBe(4)
    t.act('friend', 'elationSkill')
    t.act('friend', 'trigger')
    t.act('friend', 'followUp', false)
    t.use('basic')
    expect(t.q('cd_triggers')).toBe(4)
  })

  it('triggers 6 times at most, and his Skill resets the count', () => {
    const t = setup({ elationMate: '1501' })
    for (let i = 0; i < 8; i++) t.act('friend', 'skill', false)
    expect([t.q('cd_triggers'), t.q('fervor')]).toEqual([6, 12])
    t.use('basic')
    expect(t.q('cd_triggers')).toBe(6)
    t.use('skill')
    expect(t.q('cd_triggers')).toBe(0)
    t.act('friend', 'skill', false)
    expect(t.q('cd_triggers')).toBe(1)
  })

  it('lasts 3 turns of each ally, counted at their end, and is refreshed by the next trigger', () => {
    const t = setup({ elationMate: '1501' })
    t.act()
    t.tick('friend')
    t.tick('friend')
    t.act()
    for (let i = 0; i < 2; i++) t.tick('friend')
    t.tick('friend', 'turnStart')
    expect(has(t, 'friend', CD_MODIFIER)).toBe(true)
    t.tick('friend')
    expect(has(t, 'friend', CD_MODIFIER)).toBe(false)
    expect(has(t, 'av', CD_MODIFIER)).toBe(true)
  })
})

describe('Aventurine Waveflair: Trace B2', () => {
  it('alone: each teammate attack gives 2 Certified Banger, 1 more Punchline and Aha +25 SPD until the Instant ends', () => {
    const t = setup()
    const before = t.punchline()
    const spd = t.battle.elation.ahaSpd()
    t.act()
    t.act()
    expect(t.banger()).toBe(24)
    expect(t.punchline()).toBe(before + 4)
    expect(t.battle.elation.ahaSpd()).toBeCloseTo(spd + 50, 9)
    t.battle.timeline.bus.emit('ahaInstantEnd', { punchline: 1, extra: false, participants: [], dealt: 0 })
    expect(t.battle.elation.ahaSpd()).toBeCloseTo(spd, 9)
    t.act()
    expect(t.battle.elation.ahaSpd()).toBeCloseTo(spd + 25, 9)
    expect(spd).toBeGreaterThan(AHA_BASE_SPD)
  })

  it('with another Elation character gives none of that', () => {
    const t = setup({ elationMate: '1501' })
    const [before, spd] = [t.punchline(), t.battle.elation.ahaSpd()]
    t.act()
    expect([t.banger(), t.punchline(), t.battle.elation.ahaSpd()]).toEqual([20, before + 1, spd])
  })

  it('with only Aeon ★ Aha: nothing before the path is ascended', () => {
    const t = setup({ elationMate: '1511' })
    const before = t.punchline()
    t.act()
    expect([t.banger(), t.punchline()]).toEqual([20, before + 1])
    expect(has(t, 'friend', ASCEND_SPD_MODIFIER)).toBe(false)
  })

  it('with only Aeon ★ Aha, ascended: the solo trace, +15% / +25% team SPD and 1 / 2 more Fervor and Punchline', () => {
    for (const [level, spd, extra] of [[1, 115, 1], [2, 125, 2]] as const) {
      const t = setup({ elationMate: '1511' })
      t.battle.elation.setAscension('aha', { level, refund: 0.1 })
      expect(t.battle.timeline.spd('friend')).toBeCloseTo(spd, 9)
      expect(t.battle.timeline.spd('av')).toBeCloseTo(spd, 9)
      const before = t.punchline()
      t.act()
      expect(t.q('fervor')).toBe(1 + extra + 2)
      expect(t.punchline()).toBe(before + 1 + extra + 1)
      expect(t.banger()).toBe(22)
      t.battle.elation.setAscension('aha', undefined)
      expect(t.battle.timeline.spd('friend')).toBeCloseTo(100, 9)
    }
  })

  it('ascension does nothing with another Elation character', () => {
    const t = setup({ elationMate: '1501' })
    t.battle.elation.setAscension('aha', { level: 1, refund: 0.1 })
    expect(has(t, 'friend', ASCEND_SPD_MODIFIER)).toBe(false)
  })
})

describe('Aventurine Waveflair: Technique, switches and levels', () => {
  it('Technique: 2 Fervor and 20 more Certified Banger', () => {
    const t = setup({ techniques: true })
    expect([t.q('fervor'), t.banger()]).toEqual([2, 40])
    expect(t.hits).toHaveLength(0)
  })

  it('sends the Fribbels switches', () => {
    const t = setup()
    expect(t.cond()).toEqual({
      ultSpdBuff: false,
      certifiedBanger: true,
      certifiedBangerStacks: 20,
      punchlineStacks: 1,
      enhancedElationSkill: false,
      fervorStacks: 0,
      spdElationConversion: true,
      e1ResPen: true,
      e6Merrymaking: true,
      traceCdBuff: false,
      e4DefPen: false,
    })
    expect(t.me.instance.attackerState(t.enemy).injectedBuffs).toEqual([])
  })

  it('takes off what Fribbels adds for locked traces and a lower Ultimate level', () => {
    const table = loadLevelTable('1513', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [false, false, false]
    levels.abilities.ult = 1
    const t = setup({ elationMate: '1501', levels: new LevelView(table, levels, 0) })
    expect(t.cond().spdElationConversion).toBe(false)
    t.battle.party.setEnergy('av', 130)
    t.use('ultimate')
    const injected = t.me.instance.attackerState(t.enemy).injectedBuffs!
    expect(injected.map((b) => [b.stat, b.target, Math.round(b.value * 1000) / 1000])).toEqual([
      ['ELATION', 'team', -0.2],
      ['SPD_PERCENT', 'self', -0.18],
      ['ELATION', 'self', -0.8],
      ['CRIT_DMG', 'self', -0.48],
    ])
    expect(t.battle.timeline.spd('av')).toBeCloseTo(112, 9)
    expect(t.me.instance.teammateState(t.battle.member('friend'), t.enemy).injectedBuffs!.map((b) => b.stat)).toEqual(['ELATION'])
    t.act()
    expect(t.q('cd_triggers')).toBe(0)
  })

  it('B2 locked alone: no solo extras', () => {
    const table = loadLevelTable('1513', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    const t = setup({ levels: new LevelView(table, levels, 0) })
    const spd = t.battle.elation.ahaSpd()
    t.act()
    expect([t.banger(), t.battle.elation.ahaSpd()]).toEqual([20, spd])
    expect(t.me.instance.attackerState(t.enemy).injectedBuffs).toEqual([])
  })

  it('stops giving the team Elation when downed', () => {
    const t = setup({ elationMate: '1501' })
    expect(t.me.instance.teammateState(t.battle.member('friend'), t.enemy).injectedBuffs).toEqual([])
    t.battle.party.takeDamage('av', 2e9, 'friend')
    expect(t.me.instance.teammateState(t.battle.member('friend'), t.enemy).injectedBuffs).toMatchObject([{ stat: 'ELATION', value: -0.2 }])
  })
})

describe('Aventurine Waveflair: in a battle', () => {
  it('runs a cycle with a policy', () => {
    const battle = new Battle({
      members: [
        {
          key: 'av',
          kit: AventurineWaveflair,
          eidolon: 0,
          affinitiveEidolon: false,
          stats: { maxHp: 1e9, def: 1000, baseSpd: 134 },
          kernel: { unit: { characterId: '1513', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
        },
      ],
      policy: [{ unit: 'av', use: 'ultimate', when: [] }, { unit: 'av', use: 'skill', when: [] }, { unit: 'av', use: 'basic', when: [] }],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 3,
      start: { energy: 0.5, skillPoints: 5, techniques: true },
      kernel,
    })
    const result = battle.run()
    expect(result.actions.some((a) => a.action === 'cheers')).toBe(true)
    expect(result.actions.some((a) => a.action === 'all_in')).toBe(true)
  })
})
