import { describe, expect, it } from 'vitest'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Ally, member, setup } from './dotTrioTestKit'
import { DOT_TAKEN, Kafka, SHOCK } from './kafka'

const team = (eidolon = 0, overrides: Parameters<typeof setup>[1] = {}, extra = {}) =>
  setup([member('k', Kafka, eidolon, extra), member('a', Ally)], overrides)
const shock = `${SHOCK}:k`
const scalings = (events: { scaling: number }[]) => events.map((d) => Number(d.scaling.toFixed(6)))

describe('Kafka actions', () => {
  it('Basic ATK: 100%, +20 energy, +1 Skill Point, no Shock', () => {
    const t = team()
    expect(scalings(t.during(() => t.use('k')))).toEqual([1])
    expect(t.battle.party.get('k').energy).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.held(shock)).toBeUndefined()
  })

  it('Skill: blast 160% / 60%, then DoTs deal 75% on the primary and 50% beside it', () => {
    const t = team(0, { enemyCount: 3 })
    t.battle.party.setEnergy('k', 120)
    t.use('k', 'ultimate')
    const [left] = t.battle.adjacentEnemies(t.battle.primary)
    const events = t.during(() => t.use('k', 'skill'))
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get('k').energy).toBe(35)
    const hit = (ability: string, enemy: string) => events.find((d) => d.ability === ability && d.enemy === enemy)!.scaling
    expect(hit('SKILL', t.battle.primary)).toBeCloseTo(1.6, 12)
    expect(hit('SKILL', left!)).toBeCloseTo(0.6, 12)
    expect(hit('DOT', t.battle.primary)).toBeCloseTo(2.9 * 0.75, 12)
    expect(hit('DOT', left!)).toBeCloseTo(2.9 * 0.5, 12)
  })

  it('Ultimate: 80% to all, then Shock, then each Shock deals 120% at once; energy 5', () => {
    const t = team(0, { enemyCount: 3 })
    t.battle.party.setEnergy('k', 120)
    const events = t.during(() => t.use('k', 'ultimate'))
    expect(events.map((d) => [d.ability, Number(d.scaling.toFixed(4))])).toEqual([
      ['ULT', 0.8], ['ULT', 0.8], ['ULT', 0.8], ['DOT', 3.48], ['DOT', 3.48], ['DOT', 3.48],
    ])
    expect(t.battle.party.get('k').energy).toBe(5)
    for (const enemy of t.battle.enemies.ids) expect(t.held(shock, enemy)).toMatchObject({ turnsLeft: 2, debuff: true })
  })

  it('Shock ticks 290% at the start of the enemy\'s turn and lasts two of them', () => {
    const t = team()
    t.battle.party.setEnergy('k', 120)
    t.use('k', 'ultimate')
    expect(t.held(shock)!.duration!.tick).toBe('turnStart')
    expect(scalings(t.during(() => t.turn(t.battle.primary)))).toEqual([2.9])
    expect(t.held(shock)!.turnsLeft).toBe(1)
    expect(scalings(t.during(() => t.turn(t.battle.primary)))).toEqual([2.9])
    expect(t.held(shock)).toBeUndefined()
  })

  it('E3 and E5 raise the values; E6 adds 156% and a turn', () => {
    const t = team(6)
    expect(scalings(t.during(() => t.use('k')))).toEqual([1.1])
    t.battle.party.setEnergy('k', 120)
    const events = t.during(() => t.use('k', 'ultimate'))
    expect(events[0]!.scaling).toBeCloseTo(0.864, 12)
    expect(events[1]!.scaling).toBeCloseTo((3.18275 + 1.56) * 1.24, 12)
    expect(t.held(shock)!.turnsLeft).toBe(3)
    const skill = t.during(() => t.use('k', 'skill'))
    expect(skill[0]!.scaling).toBeCloseTo(1.76, 12)
    expect(skill[1]!.scaling).toBeCloseTo((3.18275 + 1.56) * 0.78, 12)
  })

  it('ability levels scale the values', () => {
    const table = loadLevelTable('1005', 1)!
    const max = maxLevels(table, 0)
    const levels = new LevelView(table, { ...max, abilities: { ...max.abilities, talent: 1, ult: 1 } }, 0)
    const t = team(0, {}, { levels })
    const events = t.during(() => t.use('a'))
    expect(events[1]!.scaling).toBeCloseTo(0.42, 12)
    expect(events[2]!.scaling).toBeCloseTo(1.16 * 0.8, 12)
  })
})

describe('Kafka Talent', () => {
  it('after a teammate attacks: 140% Follow-Up, +10 energy, Shock, then DoTs deal 80%', () => {
    const t = team()
    const events = t.during(() => t.use('a'))
    expect(events.map((d) => [d.attacker, d.ability, Number(d.scaling.toFixed(4))])).toEqual([
      ['a', 'BASIC', 1], ['k', 'FUA', 1.4], ['k', 'DOT', 2.32],
    ])
    expect(t.actions.map((a) => [a.actor, a.action, a.followUp])).toContainEqual(['k', 'talent_follow_up', true])
    expect(t.battle.party.get('k').energy).toBe(10)
    expect(t.held(shock)!.turnsLeft).toBe(2)
    expect(t.q('k', 'talent_charges')).toBe(1)
  })

  it('has 2 charges and regains 1 at the end of her turn only, up to 2', () => {
    const t = team()
    t.use('a')
    t.use('a')
    t.use('a')
    expect(t.actions.filter((a) => a.action === 'talent_follow_up')).toHaveLength(2)
    t.turn('a')
    expect(t.q('k', 'talent_charges')).toBe(0)
    t.turn('k')
    expect(t.q('k', 'talent_charges')).toBe(1)
    t.turn('k')
    t.turn('k')
    expect(t.q('k', 'talent_charges')).toBe(2)
  })

  it('B3: the Ultimate restores a charge; without B3 it does not, and the Follow-Up detonates nothing', () => {
    const t = team()
    t.use('a')
    t.use('a')
    t.battle.party.setEnergy('k', 120)
    t.use('k', 'ultimate')
    expect(t.q('k', 'talent_charges')).toBe(1)

    const table = loadLevelTable('1005', 1)!
    const max = maxLevels(table, 0)
    const levels = new LevelView(table, { ...max, majorTraces: [true, true, false] }, 0)
    const u = team(0, {}, { levels })
    expect(u.during(() => u.use('a')).map((d) => d.ability)).toEqual(['BASIC', 'FUA'])
    u.use('a')
    u.battle.party.setEnergy('k', 120)
    u.use('k', 'ultimate')
    expect(u.q('k', 'talent_charges')).toBe(0)
  })

  it('does not follow her own attacks, a teammate\'s buff, Additional DMG, a zone trigger or a downed Kafka', () => {
    const t = team()
    t.use('k')
    t.use('a', 'buff')
    t.use('a', 'additional')
    t.use('a', 'zone')
    expect(t.actions.filter((a) => a.action === 'talent_follow_up')).toEqual([])
    Object.assign(t.battle.party.get('k'), { downed: true })
    t.use('a')
    expect(t.actions.filter((a) => a.action === 'talent_follow_up')).toEqual([])
  })

  it('targets the primary after an AoE attack', () => {
    const t = team(0, { enemyCount: 3 })
    const fua = t.during(() => t.use('a', 'aoe')).find((d) => d.ability === 'FUA')!
    expect(fua.enemy).toBe(t.battle.primary)
  })
})

describe('Kafka eidolons, traces and state', () => {
  it('E1 goes on the targets before the damage, for 2 turns counted at turn end', () => {
    const t = team(1)
    t.use('k')
    expect(t.held(`${DOT_TAKEN}:k`)).toMatchObject({ turnsLeft: 2, duration: { tick: 'turnEnd' } })
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ e1DotDmgReceivedDebuff: true, tickCoefficient: 1 })
    const none = team()
    none.use('k')
    expect(none.held(`${DOT_TAKEN}:k`)).toBeUndefined()
  })

  it('tells the kernel B1, E1 and E2 as attacker and teammate; a downed Kafka gives neither B1 nor E2', () => {
    const t = team()
    const state = () => t.battle.member('k').instance.teammateState(t.battle.member('a'), t.battle.primary).characterConditionals
    expect(state()).toEqual({ ehrBasedBuff: true, e1DotDmgReceivedDebuff: false, e2TeamDotDmg: true })
    Object.assign(t.battle.party.get('k'), { downed: true })
    expect(state()).toEqual({ ehrBasedBuff: false, e1DotDmgReceivedDebuff: false, e2TeamDotDmg: false })
  })

  it('B1 locked: no EHR switch', () => {
    const table = loadLevelTable('1005', 1)!
    const max = maxLevels(table, 0)
    const levels = new LevelView(table, { ...max, majorTraces: [false, true, true] }, 0)
    const t = team(0, {}, { levels })
    expect(t.battle.member('k').instance.attackerState(t.battle.primary).characterConditionals).toMatchObject({ ehrBasedBuff: false })
  })

  it('E4: 2 energy for each instance of her Shock damage, a tick or a detonation', () => {
    const t = team(4)
    t.battle.party.setEnergy('k', 120)
    t.use('k', 'ultimate')
    expect(t.battle.party.get('k').energy).toBe(5 + 2)
    t.turn(t.battle.primary)
    expect(t.battle.party.get('k').energy).toBe(9)
    const e3 = team(3)
    e3.battle.party.setEnergy('k', 120)
    e3.use('k', 'ultimate')
    expect(e3.battle.party.get('k').energy).toBe(5)
  })

  it('technique: Shock (and E1) on every enemy at the start of battle', () => {
    const t = team(1, { enemyCount: 3 })
    t.battle.member('k').instance.onBattleStart!({ techniques: true })
    for (const enemy of t.battle.enemies.ids) {
      expect(t.held(shock, enemy)!.turnsLeft).toBe(2)
      expect(t.held(`${DOT_TAKEN}:k`, enemy)).toBeDefined()
    }
    const off = team()
    off.battle.member('k').instance.onBattleStart!({ techniques: false })
    expect(off.held(shock)).toBeUndefined()
  })
})
