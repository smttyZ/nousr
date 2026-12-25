import { describe, expect, it } from 'vitest'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Ally, member, profile, setup } from './dotTrioTestKit'
import { BLEED, E1_BUFF, Luka, VULN } from './luka'

const team = (eidolon = 0, overrides: Parameters<typeof setup>[1] = {}, extra = {}) =>
  setup([member('l', Luka, eidolon, extra), member('a', Ally)], overrides)
const bleed = `${BLEED}:l`
const table = loadLevelTable('1111', 0)!
const view = (change: Partial<ReturnType<typeof maxLevels>>, eidolon = 0) => new LevelView(table, { ...maxLevels(table, eidolon), ...change }, eidolon)
const energy = (t: ReturnType<typeof team>) => t.battle.party.get('l').energy

describe('Luka actions', () => {
  it('Basic ATK: 100%, +20 energy, +1 Skill Point, 1 Fighting Will (B2: +3 energy)', () => {
    const t = team()
    expect(t.q('l', 'fighting_will')).toBe(1)
    expect(t.during(() => t.use('l')).map((d) => d.scaling)).toEqual([1])
    expect(t.q('l', 'fighting_will')).toBe(2)
    expect(energy(t)).toBe(23)
    expect(t.battle.skillPoints).toBe(4)
    const locked = team(0, {}, { levels: view({ majorTraces: [true, false, true] }) })
    locked.use('l')
    expect(energy(locked)).toBe(20)
  })

  it('at 2 Fighting Will the Basic is Sky-Shatter Fist: 4.5 punches and the uppercut, consumes 2, gains none', () => {
    const t = team()
    t.use('l')
    expect(t.q('l', 'enhanced_basic')).toBe(true)
    const events = t.during(() => t.use('l'))
    expect(events).toHaveLength(1)
    expect(events[0]!.scaling).toBeCloseTo(4.5 * 0.2 + 0.8, 12)
    expect(t.requests.some((r) => r.attacker.characterConditionals?.basicEnhanced === true && r.attacker.characterConditionals.basicEnhancedExtraHits === 1.5)).toBe(true)
    expect(t.actions.at(-1)!.action).toBe('enhanced_basic')
    expect(t.q('l', 'fighting_will')).toBe(0)
    expect(energy(t)).toBe(43)
    expect(t.battle.skillPoints).toBe(5)
    const locked = team(0, {}, { levels: view({ majorTraces: [true, true, false] }) })
    locked.use('l')
    expect(locked.during(() => locked.use('l'))[0]!.scaling).toBeCloseTo(3 * 0.2 + 0.8, 12)
  })

  it('Skill: 120%, then Bleed for 3 turns, +30 energy, 1 Fighting Will', () => {
    const t = team()
    expect(t.during(() => t.use('l', 'skill')).map((d) => d.scaling)).toEqual([1.2])
    expect(t.held(bleed)).toMatchObject({ turnsLeft: 3, debuff: true, duration: { tick: 'turnStart' } })
    expect(t.q('l', 'fighting_will')).toBe(2)
    expect(energy(t)).toBe(33)
    expect(t.battle.skillPoints).toBe(2)
  })

  it('Bleed: the lower of 24% Max HP and 338% of ATK', () => {
    const hp = profile.hp
    const low = team()
    low.use('l', 'skill')
    // ATK 3,000: the cap is 3.38 of it, and the profile enemy's 24% Max HP is what it is.
    const expected = Math.min(3.38, (0.24 * low.battle.enemyHp(low.battle.primary).max) / 3000)
    expect(hp).toBeDefined()
    expect(low.during(() => low.turn(low.battle.primary))[0]!.scaling).toBeCloseTo(expected, 12)
    const rich = team()
    rich.use('l', 'skill')
    const atk = (0.24 * rich.battle.enemyHp(rich.battle.primary).max) / 2
    const req = rich.battle
    req.combatStats = () => ({ ATK: atk, DEF: 0, HP: 0, SPD: 0, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 })
    expect(rich.during(() => rich.turn(rich.battle.primary))[0]!.scaling).toBeCloseTo(2, 12)
  })

  it('the uppercut makes his Bleed deal 85%', () => {
    const t = team()
    t.use('l', 'skill')
    const events = t.during(() => t.use('l'))
    expect(events.map((d) => d.ability)).toEqual(['BASIC', 'DOT'])
    const tick = t.during(() => t.turn(t.battle.primary))[0]!.scaling
    expect(events[1]!.scaling).toBeCloseTo(0.85 * tick, 12)
  })

  it('no detonation on an enemy that is not Bleeding', () => {
    const t = team(6)
    t.use('l')
    expect(t.during(() => t.use('l')).map((d) => d.ability)).toEqual(['BASIC'])
  })

  it('E6: then 8% once per punch, 4.5 instances expected', () => {
    const t = team(6)
    t.use('l', 'skill')
    const before = t.dots.length
    t.use('l')
    const instances = t.dots.slice(before)
    expect(instances.map((d) => d.chance)).toEqual([1, 1, 1, 1, 1, 0.5])
    const [talent, ...e6] = instances.map((d) => d.damage)
    const full = talent! / 0.884
    expect(e6.reduce((a, b) => a + b, 0)).toBeCloseTo(full * 0.08 * 4.5, 9)
  })

  it('Ultimate: costs 130, +5, 2 Fighting Will, +20% DMG taken for 3 turns before 330%', () => {
    const t = team()
    expect(t.battle.member('l').instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('l', 130)
    expect(t.during(() => t.use('l', 'ultimate')).map((d) => d.scaling)).toEqual([3.3])
    expect(energy(t)).toBe(5 + 6)
    expect(t.q('l', 'fighting_will')).toBe(3)
    expect(t.held(`${VULN}:l`)).toMatchObject({ turnsLeft: 3, duration: { tick: 'turnEnd' } })
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ targetUltDebuffed: true })
    expect(t.battle.member('l').instance.teammateState(t.battle.member('a'), t.battle.primary).characterConditionals).toEqual({ targetUltDebuffed: true })
  })

  it('Fighting Will stops at 4 and B2 pays only for what was obtained', () => {
    const t = team()
    t.battle.party.setEnergy('l', 130)
    t.use('l', 'ultimate')
    t.battle.party.setEnergy('l', 130)
    t.use('l', 'ultimate')
    expect(t.q('l', 'fighting_will')).toBe(4)
    expect(energy(t)).toBe(5 + 3)
  })

  it('E3 and E5 raise the values', () => {
    const t = team(5)
    expect(t.during(() => t.use('l', 'skill'))[0]!.scaling).toBeCloseTo(1.32, 12)
    const enhanced = t.during(() => t.use('l'))
    expect(enhanced[0]!.scaling).toBeCloseTo(4.5 * 0.22 + 0.88, 12)
    expect(enhanced[1]!.damage).toBeCloseTo((enhanced[1]!.damage / 0.884) * 0.884, 9)
    t.battle.party.setEnergy('l', 130)
    expect(t.during(() => t.use('l', 'ultimate'))[0]!.scaling).toBeCloseTo(3.564, 12)
  })

  it('ability levels scale the values and inject the Ultimate\'s difference', () => {
    const levels = view({ abilities: { ...maxLevels(table, 0).abilities, ult: 1 } })
    const t = team(0, {}, { levels })
    t.battle.party.setEnergy('l', 130)
    expect(t.during(() => t.use('l', 'ultimate'))[0]!.scaling).toBeCloseTo(1.98, 12)
    const buff = t.battle.member('l').instance.attackerState(t.battle.primary).injectedBuffs![0]!
    expect(buff).toMatchObject({ stat: 'VULNERABILITY', target: 'team' })
    expect(buff.value).toBeCloseTo(-0.08, 9)
  })
})

describe('Luka eidolons and technique', () => {
  it('E1: acting on a Bleeding enemy gives +15% DMG for 2 of his turns, not from the Skill that Bleeds it', () => {
    const t = team(1)
    const id = `${E1_BUFF}:l`
    const buff = () => t.battle.member('l').instance.attackerState(t.battle.primary).injectedBuffs
    t.use('l', 'skill')
    expect(t.battle.timeline.modifiers.get('l', id)).toBeUndefined()
    t.use('l', 'skill')
    expect(t.battle.timeline.modifiers.get('l', id)).toMatchObject({ turnsLeft: 2, duration: { tick: 'turnEnd' } })
    expect(buff()).toEqual([{ stat: 'DMG_PERCENT', value: 0.15, target: 'self', label: 'Luka E1' }])
    const none = team()
    none.use('l', 'skill')
    none.use('l', 'skill')
    expect(none.battle.timeline.modifiers.get('l', id)).toBeUndefined()
  })

  it('E2: a Skill on a Physical-weak enemy gives 1 more Fighting Will', () => {
    const weak = team(2)
    weak.use('l', 'skill')
    expect(weak.q('l', 'fighting_will')).toBe(3)
    const other = team(2, { weaknesses: ['Fire'] })
    other.use('l', 'skill')
    expect(other.q('l', 'fighting_will')).toBe(2)
    const e1 = team(1)
    e1.use('l', 'skill')
    expect(e1.q('l', 'fighting_will')).toBe(2)
  })

  it('E4: one ATK stack per Fighting Will obtained, not the starting one, at most 4', () => {
    const t = team(4, { weaknesses: ['Fire'] })
    const stacks = () => t.battle.member('l').instance.attackerState(t.battle.primary).characterConditionals!.e4TalentStacks
    expect(stacks()).toBe(0)
    t.use('l', 'skill')
    expect(stacks()).toBe(1)
    for (let i = 0; i < 6; i++) t.use('l', i % 2 ? 'skill' : 'basic')
    t.battle.party.setEnergy('l', 130)
    t.use('l', 'ultimate')
    t.battle.party.setEnergy('l', 130)
    t.use('l', 'ultimate')
    expect(stacks()).toBe(4)
    // E4 includes E2: on a Physical-weak enemy the Skill obtains two.
    const weak = team(4)
    weak.use('l', 'skill')
    expect(weak.battle.member('l').instance.attackerState(weak.battle.primary).characterConditionals!.e4TalentStacks).toBe(2)
    const e3 = team(3)
    e3.use('l', 'skill')
    expect(e3.battle.member('l').instance.attackerState(e3.battle.primary).characterConditionals!.e4TalentStacks).toBe(0)
  })

  it('E4: the Ultimate\'s 2 Fighting Will are two stacks', () => {
    const t = team(4)
    t.battle.party.setEnergy('l', 130)
    t.use('l', 'ultimate')
    expect(t.battle.member('l').instance.attackerState(t.battle.primary).characterConditionals!.e4TalentStacks).toBe(2)
  })

  it('technique: Bleed on a random enemy and 1 more Fighting Will', () => {
    const t = team(0, { enemyCount: 3 })
    t.battle.member('l').instance.onBattleStart!({ techniques: true })
    for (const enemy of t.battle.enemies.ids) expect(t.held(bleed, enemy)!.chance).toBeCloseTo(1 / 3, 12)
    expect(t.q('l', 'fighting_will')).toBe(2)
    expect(energy(t)).toBe(3)
    const off = team()
    off.battle.member('l').instance.onBattleStart!({ techniques: false })
    expect(off.held(bleed)).toBeUndefined()
    expect(off.q('l', 'fighting_will')).toBe(1)
  })
})
