import { describe, expect, it } from 'vitest'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Ally, member, setup } from './dotTrioTestKit'
import { BURN, FIREKISS, Guinaifen, RES_DOWN } from './guinaifen'
import { Kafka } from './kafka'

const team = (eidolon = 0, overrides: Parameters<typeof setup>[1] = {}, extra = {}) =>
  setup([member('g', Guinaifen, eidolon, extra), member('a', Ally)], overrides)
const burn = `${BURN}:g`
const kiss = `${FIREKISS}:g`
const table = loadLevelTable('1210', 0)!
const view = (change: Partial<ReturnType<typeof maxLevels>>, eidolon = 0) => new LevelView(table, { ...maxLevels(table, eidolon), ...change }, eidolon)

describe('Guinaifen actions', () => {
  it('Skill: Burns the blast first, 120% / 40%, +30 energy, -1 Skill Point', () => {
    const t = team(0, { enemyCount: 3 })
    const events = t.during(() => t.use('g', 'skill'))
    const [left] = t.battle.adjacentEnemies(t.battle.primary)
    expect(events.find((d) => d.enemy === t.battle.primary)!.scaling).toBeCloseTo(1.2, 12)
    expect(events.find((d) => d.enemy === left)!.scaling).toBeCloseTo(0.4, 12)
    expect(t.battle.party.get('g').energy).toBe(30)
    expect(t.battle.skillPoints).toBe(2)
    for (const enemy of t.battle.enemies.ids) expect(t.held(burn, enemy)).toMatchObject({ turnsLeft: 2, debuff: true, duration: { tick: 'turnStart' } })
    // The Burn is there before the hit, so the hit's state already has B3's switch.
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ enemyBurned: true, skillDot: true })
  })

  it('Basic ATK: 100%, B1 Burns (as the Basic\'s 80% base chance); without B1 it does not', () => {
    const t = team()
    expect(t.during(() => t.use('g')).map((d) => d.scaling)).toEqual([1])
    expect(t.battle.party.get('g').energy).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.held(burn)).toBeDefined()
    expect(t.battle.member('g').instance.attackerState(t.battle.primary).characterConditionals).toMatchObject({ skillDot: false })
    const locked = team(0, {}, { levels: view({ majorTraces: [false, true, true] }) })
    locked.use('g')
    expect(locked.held(burn)).toBeUndefined()
  })

  it('Burn ticks 218.208% for two enemy turns', () => {
    const t = team()
    t.use('g', 'skill')
    expect(t.during(() => t.turn(t.battle.primary)).map((d) => d.scaling)).toEqual([2.18208])
    expect(t.during(() => t.turn(t.battle.primary))).toHaveLength(1)
    expect(t.during(() => t.turn(t.battle.primary))).toHaveLength(0)
  })

  it('Ultimate: 120% to all, then each of her Burns deals 92%', () => {
    const t = team(0, { enemyCount: 3 })
    t.use('g', 'skill')
    t.battle.party.setEnergy('g', 120)
    const events = t.during(() => t.use('g', 'ultimate'))
    expect(events.filter((d) => d.ability === 'ULT').map((d) => d.scaling)).toEqual([1.2, 1.2, 1.2])
    const ticks = events.filter((d) => d.ability === 'DOT')
    expect(ticks).toHaveLength(3)
    expect(ticks[0]!.scaling).toBeCloseTo(2.18208 * 0.92, 12)
    expect(t.battle.party.get('g').energy).toBe(5)
    const unburned = team()
    unburned.battle.party.setEnergy('g', 120)
    expect(unburned.during(() => unburned.use('g', 'ultimate')).map((d) => d.ability)).toEqual(['ULT'])
  })

  it('the Ultimate sets off every Burn on an enemy, whoever inflicted it, and no other DoT', () => {
    const t = team()
    const { battle } = t
    const dealt: string[] = []
    for (const [id, type] of [['other.burn', 'burn'], ['other.shock', 'shock']] as const) {
      battle.dots.define(id, { types: [type], deal: (_enemy, share) => (dealt.push(`${id} ${share.toFixed(2)}`), 0) })
      battle.applyDebuff({ id, target: battle.primary, source: 'g', duration: { turns: 2, tick: 'turnStart' } })
    }
    battle.party.setEnergy('g', 120)
    t.use('g', 'ultimate')
    expect(dealt).toEqual(['other.burn 0.92'])
    expect(t.q('g', 'firekiss')).toBeCloseTo(1, 12)
  })

  it('E3 and E5 raise the values', () => {
    const t = team(5)
    expect(t.during(() => t.use('g', 'skill'))[0]!.scaling).toBeCloseTo(1.32, 12)
    t.battle.party.setEnergy('g', 120)
    const events = t.during(() => t.use('g', 'ultimate'))
    expect(events[0]!.scaling).toBeCloseTo(1.296, 12)
    expect(events[1]!.scaling).toBeCloseTo(2.400324 * 0.96, 12)
  })

  it('ability levels scale the values', () => {
    const levels = view({ abilities: { ...maxLevels(table, 0).abilities, skill: 1 } })
    const t = team(0, {}, { levels })
    expect(t.during(() => t.use('g', 'skill'))[0]!.scaling).toBeCloseTo(0.6, 12)
  })

  it('E2: +40% on a Burn applied to an already Burned enemy', () => {
    const t = team(2)
    t.use('g', 'skill')
    expect(t.during(() => t.turn(t.battle.primary))[0]!.scaling).toBeCloseTo(2.18208, 12)
    t.use('g', 'skill')
    expect(t.during(() => t.turn(t.battle.primary))[0]!.scaling).toBeCloseTo(2.58208, 12)
    const e1 = team(1)
    e1.use('g', 'skill')
    e1.use('g', 'skill')
    expect(e1.during(() => e1.turn(e1.battle.primary))[0]!.scaling).toBeCloseTo(2.18208, 12)
  })
})

/** A Skill with the Skill Point it needs: these tests use more than the team starts with. */
const skill = (t: ReturnType<typeof team>) => {
  t.battle.gainSkillPoints(1)
  t.use('g', 'skill')
}

describe('Firekiss', () => {
  it('one stack after each Burn instance, at most 3, +7% each, told to the kernel and kept for teammates', () => {
    const t = team()
    skill(t)
    expect(t.q('g', 'firekiss')).toBe(0)
    for (const expected of [1, 2]) {
      t.turn(t.battle.primary)
      expect(t.q('g', 'firekiss')).toBeCloseTo(expected, 12)
      skill(t)
    }
    t.turn(t.battle.primary)
    skill(t)
    t.turn(t.battle.primary)
    expect(t.q('g', 'firekiss')).toBeCloseTo(3, 12)
    const state = t.battle.member('g').instance.teammateState(t.battle.member('a'), t.battle.primary)
    expect(state.characterConditionals).toEqual({ talentDebuffStacks: 3, e1EffectResShred: false })
    expect(state.injectedBuffs).toEqual([])
  })

  it('E6 allows a fourth stack', () => {
    const t = team(6)
    for (let i = 0; i < 5; i++) {
      skill(t)
      t.turn(t.battle.primary)
    }
    expect(t.q('g', 'firekiss')).toBeCloseTo(4, 12)
  })

  it('lasts 3 turns of the enemy after the one it was given in (on the real turn order)', () => {
    const t = team()
    const primary = t.battle.primary
    let ended = 0
    t.battle.timeline.bus.on('turnEnd', (x) => {
      if (x.unit === primary) ended++
    })
    const enemyTurn = () => {
      const before = ended
      while (ended === before) t.battle.timeline.step()
    }
    t.use('g', 'skill')
    enemyTurn()
    // Given at the start of that turn by the Burn: that turn's end does not count.
    expect(t.held(kiss)).toMatchObject({ turnsLeft: 3, duration: { tick: 'turnEnd' } })
    enemyTurn()
    // The Burn's second and last instance refreshed it.
    expect(t.held(kiss)).toMatchObject({ turnsLeft: 3 })
    expect(t.q('g', 'firekiss')).toBeCloseTo(2, 12)
    expect(t.held(burn)).toBeUndefined()
    enemyTurn()
    expect(t.held(kiss)!.turnsLeft).toBe(2)
    enemyTurn()
    expect(t.held(kiss)!.turnsLeft).toBe(1)
    enemyTurn()
    expect(t.held(kiss)).toBeUndefined()
    expect(t.q('g', 'firekiss')).toBe(0)
  })

  it('a teammate detonating the Burn gives a stack; a Shock does not; a downed Guinaifen gives none', () => {
    const t = setup([member('g', Guinaifen), member('k', Kafka)])
    // Kafka's Follow-Up answers the Skill and detonates the Burn: one stack.
    t.use('g', 'skill')
    expect(t.q('g', 'firekiss')).toBeCloseTo(1, 12)
    // Her own Skill detonates it again.
    t.use('k', 'skill')
    expect(t.q('g', 'firekiss')).toBeCloseTo(2, 12)
    const u = setup([member('g', Guinaifen), member('k', Kafka)])
    u.battle.party.setEnergy('k', 120)
    u.use('k', 'ultimate')
    expect(u.q('g', 'firekiss')).toBe(0)
    const d = team()
    d.use('g', 'skill')
    Object.assign(d.battle.party.get('g'), { downed: true })
    d.turn(d.battle.primary)
    expect(d.q('g', 'firekiss')).toBe(0)
  })

  it('the level below maximum is injected per stack', () => {
    const levels = view({ abilities: { ...maxLevels(table, 0).abilities, talent: 1 } })
    const t = team(0, {}, { levels })
    t.use('g', 'skill')
    t.turn(t.battle.primary)
    const buffs = t.battle.member('g').instance.attackerState(t.battle.primary).injectedBuffs!
    expect(buffs[0]).toMatchObject({ stat: 'VULNERABILITY', target: 'team' })
    expect(buffs[0]!.value).toBeCloseTo(-0.03, 6)
  })
})

describe('Guinaifen traces, eidolons and technique', () => {
  it('B2: advanced 25% at the start of battle', () => {
    const t = team()
    const av = () => t.battle.timeline.av('g')
    const before = av()
    t.battle.member('g').instance.onBattleStart!({ techniques: false })
    expect(av()).toBeCloseTo(before * 0.75, 9)
    const locked = team(0, {}, { levels: view({ majorTraces: [true, false, true] }) })
    const full = locked.battle.timeline.av('g')
    locked.battle.member('g').instance.onBattleStart!({ techniques: false })
    expect(locked.battle.timeline.av('g')).toBeCloseTo(full, 9)
  })

  it('B3 locked: the switch is off', () => {
    const t = team(0, {}, { levels: view({ majorTraces: [true, true, false] }) })
    t.use('g', 'skill')
    expect(t.battle.member('g').instance.attackerState(t.battle.primary).characterConditionals).toMatchObject({ enemyBurned: false })
  })

  it('E1: the Skill lowers Effect RES on its targets for 2 turns', () => {
    const t = team(1)
    t.use('g', 'skill')
    expect(t.held(`${RES_DOWN}:g`)).toMatchObject({ turnsLeft: 2, duration: { tick: 'turnEnd' } })
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ e1EffectResShred: true })
    const none = team()
    none.use('g', 'skill')
    expect(none.held(`${RES_DOWN}:g`)).toBeUndefined()
  })

  it('E4: 2 energy per instance of her Burn', () => {
    const t = team(4)
    t.use('g', 'skill')
    t.turn(t.battle.primary)
    expect(t.battle.party.get('g').energy).toBe(32)
    const e3 = team(3)
    e3.use('g', 'skill')
    e3.turn(e3.battle.primary)
    expect(e3.battle.party.get('g').energy).toBe(30)
  })

  it('technique: 4 random hits, each a Firekiss stack, expected over the enemies', () => {
    const one = team()
    one.battle.member('g').instance.onBattleStart!({ techniques: true })
    expect(one.q('g', 'firekiss')).toBeCloseTo(3, 12)
    const three = team(0, { enemyCount: 3 })
    three.battle.member('g').instance.onBattleStart!({ techniques: true })
    // Binomial(4, 1/3) stacks, capped at 3: 4/3 minus the excess of the all-four case.
    expect(three.q('g', 'firekiss')).toBeCloseTo(4 / 3 - 1 / 81, 9)
    expect(three.held(kiss)!.chance).toBeCloseTo(1 - (2 / 3) ** 4, 12)
    const off = team()
    off.battle.member('g').instance.onBattleStart!({ techniques: false })
    expect(off.held(kiss)).toBeUndefined()
  })
})
