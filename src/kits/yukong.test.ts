import { describe, expect, it } from 'vitest'
import { Yukong, YUKONG_E1_SPD, yukongScalings } from './yukong'
import { injectedSum, makeBattle, profile, stubKit } from './supportTestKit'
import type { Seat } from './supportTestKit'

/** Yukong (first to act) and two stubs. */
function setup(seat: Partial<Seat> = {}, options: Parameters<typeof makeBattle>[1] = {}) {
  return makeBattle(
    [{ key: 'yukong', kit: Yukong, speed: 120, ...seat }, { key: 'dps', kit: stubKit(), speed: 100 }, { key: 'sup', kit: stubKit(), speed: 80 }],
    options,
  )
}
type T = ReturnType<typeof setup>
const stacks = (t: T) => t.battle.member('yukong').instance.quantities!.roaring_bowstrings!()
const told = (t: T) => t.given('yukong', 'dps').characterConditionals!
const ult = (t: T) => {
  t.battle.party.setEnergy('yukong', 130)
  t.use('yukong', 'ultimate')
}

describe('Yukong: numbers', () => {
  it('by eidolon: E3 Skill and Basic ATK, E5 Ultimate and Talent', () => {
    expect(yukongScalings(0)).toEqual({ basic: 1, skillAtk: 0.8, ult: 3.8, ultCr: 0.28, ultCd: 0.65, talent: 0.8 })
    expect(yukongScalings(3)).toEqual({ basic: 1.1, skillAtk: 0.88, ult: 3.8, ultCr: 0.28, ultCd: 0.65, talent: 0.8 })
    expect(yukongScalings(5)).toEqual({ basic: 1.1, skillAtk: 0.88, ult: 4.104, ultCr: 0.294, ultCd: 0.702, talent: 0.88 })
  })
})

describe('Yukong: Basic ATK and Talent', () => {
  it('the Talent is on every other turn: +80% and twice the toughness', () => {
    const t = setup()
    const got: Array<[number, number]> = []
    let toughness = profile.toughness
    for (let i = 0; i < 3; i++) {
      t.turn('yukong', () => t.use('yukong', 'basic'))
      got.push([Number(t.dealt.at(-1)!.scaling!.toFixed(3)), toughness - t.battle.enemies.toughness(t.battle.primary)])
      toughness = t.battle.enemies.toughness(t.battle.primary)
    }
    expect(got).toEqual([[1.8, 60], [1, 30], [1.8, 60]])
    expect(t.energy('yukong')).toBe(60)
    expect(t.battle.member('yukong').instance.quantities!.talent_ready!()).toBe(false)
  })
  it('E5: 110% + 88%', () => {
    const t = setup({ eidolon: 5 })
    t.use('yukong', 'basic')
    expect(t.dealt[0]!.scaling).toBeCloseTo(1.98)
  })
})

describe('Yukong: Roaring Bowstrings', () => {
  it('2 stacks, kept by the Skill\'s own turn, one lost at the end of each ally turn after', () => {
    const t = setup()
    expect(told(t)).toMatchObject({ roaringBowstringsActive: false })
    t.turn('yukong', () => t.use('yukong', 'skill'))
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy('yukong')).toBe(32)
    expect(stacks(t)).toBe(2)
    t.turn('dps')
    expect(stacks(t)).toBe(1)
    expect(told(t)).toMatchObject({ roaringBowstringsActive: true, ultBuff: false })
    expect(t.mine('yukong').characterConditionals).toMatchObject({ roaringBowstringsActive: true })
    t.turn('sup')
    expect(stacks(t)).toBe(0)
    expect(told(t)).toMatchObject({ roaringBowstringsActive: false })
  })
  it('her own later turn takes one too, and an enemy turn does not', () => {
    const t = setup()
    const log: Array<{ unit: string, before: number, after: number }> = []
    let before = 0
    t.battle.timeline.bus.on('turnStart', () => { before = stacks(t) as number })
    t.battle.timeline.bus.on('turnEnd', (turn) => log.push({ unit: turn.unit, before, after: stacks(t) as number }))
    for (let i = 0; i < 3; i++) t.turn('yukong', () => t.use('yukong', 'skill'))
    t.turn('yukong')
    const enemies = log.filter((x) => x.unit.startsWith('enemy') && x.before > 0)
    expect(enemies.length).toBeGreaterThan(0)
    for (const x of enemies) expect(x.after).toBe(x.before)
    // Her last turn used no Skill: it took a stack.
    const last = log.at(-1)!
    expect(last.unit).toBe('yukong')
    expect(last.after).toBe(Math.max(0, last.before - 1))
  })
  it('gone when she is downed', () => {
    const t = setup()
    t.use('yukong', 'skill')
    t.battle.party.takeDamage('yukong', 2e6, 'yukong')
    expect(stacks(t)).toBe(0)
    expect(told(t)).toMatchObject({ teamImaginaryDmgBoost: false })
  })
  it('technique: 2 stacks, only with techniques on', () => {
    const off = setup()
    off.start(false)
    expect(stacks(off)).toBe(0)
    const on = setup()
    on.start(true)
    expect(stacks(on)).toBe(2)
    on.turn('yukong')
    expect(stacks(on)).toBe(1)
  })
})

describe('Yukong: Ultimate', () => {
  it('380% ATK, 90 toughness, leaves 5 energy; the CRIT buff needs stacks', () => {
    const t = setup()
    expect(t.battle.member('yukong').instance.actions.ultimate!.canUse()).toBe(false)
    ult(t)
    expect(t.energy('yukong')).toBe(5)
    expect(t.dealt[0]).toMatchObject({ ability: 'ULT', scaling: 3.8 })
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(profile.toughness - 90)
    expect(told(t)).toMatchObject({ ultBuff: false })
    t.use('yukong', 'skill')
    expect(told(t)).toMatchObject({ ultBuff: false })
    ult(t)
    expect(told(t)).toMatchObject({ ultBuff: true })
  })
  it('the CRIT buff goes with the last stack, and a new Skill does not bring it back', () => {
    const t = setup()
    t.turn('yukong', () => {
      t.use('yukong', 'skill')
      ult(t)
    })
    t.turn('dps')
    t.turn('sup')
    expect(told(t)).toMatchObject({ ultBuff: false })
    t.use('yukong', 'skill')
    expect(told(t)).toMatchObject({ ultBuff: false })
  })
  it('E6: gives a stack first, so it always has the CRIT buff', () => {
    const t = setup({ eidolon: 6 })
    ult(t)
    expect(stacks(t)).toBe(1)
    expect(told(t)).toMatchObject({ ultBuff: true })
    ult(t)
    ult(t)
    expect(stacks(t)).toBe(2)
  })
  it('at E3 and E4 takes back Fribbels\' early step of the CRIT values, at E5 nothing', () => {
    for (const [eidolon, cr, cd] of [[0, 0, 0], [3, -0.014, -0.052], [4, -0.014, -0.052], [5, 0, 0]] as const) {
      const t = setup({ eidolon })
      t.use('yukong', 'skill')
      ult(t)
      for (const buffs of [t.given('yukong', 'dps').injectedBuffs, t.mine('yukong').injectedBuffs]) {
        expect(injectedSum(buffs, 'CRIT_RATE')).toBeCloseTo(cr, 9)
        expect(injectedSum(buffs, 'CRIT_DMG')).toBeCloseTo(cd, 9)
      }
    }
  })
})

describe('Yukong: traces and eidolons', () => {
  it('B3: 2 energy for each ally action with stacks up, not for a follow-up or trigger', () => {
    const t = setup()
    t.use('dps', 'basic')
    expect(t.energy('yukong')).toBe(0)
    t.use('yukong', 'skill')
    expect(t.energy('yukong')).toBe(32)
    t.use('dps', 'basic')
    t.use('dps', 'ultimate')
    t.use('dps', 'followUp')
    t.use('dps', 'trigger')
    expect(t.energy('yukong')).toBe(36)
  })
  it('B3 is raised by Energy Regeneration Rate and gone when locked', () => {
    const t = setup({ energyRegen: 0.5 })
    t.use('yukong', 'skill')
    t.use('dps', 'basic')
    expect(t.energy('yukong')).toBeCloseTo(30 * 1.5 + 3 + 3)
    const locked = setup({ levels: { character: '1207', majorTraces: [true, false, false] } })
    locked.use('yukong', 'skill')
    locked.use('dps', 'basic')
    expect(locked.energy('yukong')).toBe(30)
    expect(told(locked)).toMatchObject({ teamImaginaryDmgBoost: false })
  })
  it('E1: all allies SPD +10% for 2 turns at the start', () => {
    const t = setup({ eidolon: 1 })
    t.start()
    expect(t.battle.timeline.spd('dps')).toBeCloseTo(110)
    expect(told(t)).toMatchObject({ initialSpeedBuff: true })
    t.turn('dps')
    expect(t.has('dps', YUKONG_E1_SPD)).toBe(true)
    t.turn('dps')
    expect(t.has('dps', YUKONG_E1_SPD)).toBe(false)
    const e0 = setup()
    e0.start()
    expect(e0.has('dps', YUKONG_E1_SPD)).toBe(false)
  })
  it('E2: 5 energy once for each full ally, again after her Ultimate', () => {
    const t = setup({ eidolon: 2 })
    t.battle.party.gainEnergy('dps', 120, { fixed: true })
    expect(t.energy('yukong')).toBe(5)
    t.battle.party.gainEnergy('dps', 1, { fixed: true })
    expect(t.energy('yukong')).toBe(5)
    ult(t)
    t.battle.party.gainEnergy('dps', 1, { fixed: true })
    expect(t.energy('yukong')).toBe(10)
    const e1 = setup({ eidolon: 1 })
    e1.battle.party.gainEnergy('dps', 120, { fixed: true })
    expect(e1.energy('yukong')).toBe(0)
  })
  it('E2 counts an ally already full at the start', () => {
    const t = setup({ eidolon: 2 })
    t.battle.party.setEnergy('sup', 120)
    t.start()
    expect(t.energy('yukong')).toBe(5)
  })
  it('lower levels', () => {
    const t = setup({ levels: { character: '1207', abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } } })
    t.use('yukong', 'basic')
    expect(t.dealt[0]!.scaling).toBeCloseTo(0.5 + 0.4)
    t.use('yukong', 'skill')
    ult(t)
    expect(t.dealt.at(-1)!.scaling).toBeCloseTo(2.28)
    const buffs = t.given('yukong', 'dps').injectedBuffs
    expect(injectedSum(buffs, 'ATK_PERCENT')).toBeCloseTo(0.4 - 0.8)
    expect(injectedSum(buffs, 'CRIT_RATE')).toBeCloseTo(0.21 - 0.28)
    expect(injectedSum(buffs, 'CRIT_DMG')).toBeCloseTo(0.39 - 0.65)
  })
})
