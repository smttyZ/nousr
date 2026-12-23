import { describe, expect, it } from 'vitest'
import { Bronya, BRONYA_DEF, BRONYA_E2, BRONYA_SKILL, BRONYA_TECHNIQUE, BRONYA_ULT, bronyaScalings } from './bronya'
import { injectedSum, makeBattle, profile, stubKit } from './supportTestKit'
import type { Seat } from './supportTestKit'

const bronya = (seat: Partial<Seat> = {}): Seat => ({ key: 'bronya', kit: Bronya, speed: 100, ...seat })

/** Bronya (first to act at 120 SPD) and two stubs. */
function setup(seat: Partial<Seat> = {}, options: Parameters<typeof makeBattle>[1] = {}) {
  return makeBattle([bronya({ speed: 120, ...seat }), { key: 'dps', kit: stubKit(), speed: 100 }, { key: 'sup', kit: stubKit(), speed: 80 }], options)
}

describe('Bronya: numbers', () => {
  it('by eidolon: E3 Ultimate and Talent, E5 Skill and Basic ATK', () => {
    expect(bronyaScalings(0)).toEqual({ basic: 1, skillDmg: 0.66, ultAtk: 0.55, ultShare: 0.16, ultFlat: 0.2, talentAdvance: 0.3 })
    expect(bronyaScalings(3)).toEqual({ basic: 1, skillDmg: 0.66, ultAtk: 0.594, ultShare: 0.168, ultFlat: 0.216, talentAdvance: 0.33 })
    expect(bronyaScalings(5)).toMatchObject({ basic: 1.1, skillDmg: 0.726 })
  })
})

describe('Bronya: Basic ATK and Talent', () => {
  it('+20 energy, +1 SP, 30 toughness, and her next action 30% sooner (33% at E3)', () => {
    for (const [eidolon, advance] of [[0, 0.3], [3, 0.33]] as const) {
      const t = setup({ eidolon })
      t.turn('bronya', () => {
        const before = t.battle.timeline.gauge('bronya')
        t.use('bronya', 'basic')
        expect(before - t.battle.timeline.gauge('bronya')).toBeCloseTo(10000 * advance, 6)
      })
      expect(t.battle.skillPoints).toBe(4)
      expect(t.energy('bronya')).toBe(20)
      expect(t.dealt[0]).toMatchObject({ ability: 'BASIC', scaling: 1 })
      expect(t.battle.enemies.toughness(t.battle.primary)).toBe(profile.toughness - 30)
    }
  })
  it('is 110% at E5', () => {
    const t = setup({ eidolon: 5 })
    t.use('bronya', 'basic')
    expect(t.dealt[0]!.scaling).toBeCloseTo(1.1)
  })
})

describe('Bronya: Skill', () => {
  it('costs 1 SP, gives 30 energy, and the ally acts at once; herself she does not advance', () => {
    const t = setup()
    t.turn('bronya', () => t.use('bronya', 'skill', 'sup'))
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy('bronya')).toBe(30)
    expect(t.battle.timeline.gauge('sup')).toBe(0)
    const self = setup()
    self.turn('bronya', () => {
      const before = self.battle.timeline.gauge('bronya')
      self.use('bronya', 'skill', 'bronya')
      expect(self.battle.timeline.gauge('bronya')).toBe(before)
    })
  })
  it('needs a standing ally and a Skill Point', () => {
    const t = setup()
    expect(() => t.use('bronya', 'skill')).toThrow(/needs a target/)
    expect(() => t.use('bronya', 'skill', 'nobody')).toThrow(/not an ally/)
    t.battle.party.takeDamage('sup', 2e6, 'sup')
    expect(() => t.use('bronya', 'skill', 'sup')).toThrow(/downed/)
    const dry = setup({}, { start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(dry.battle.member('bronya').instance.actions.skill!.canUse()).toBe(false)
  })
  it('DMG buff: the ally holds it through its next turn end (2 turns at E6); only the target', () => {
    for (const [eidolon, turns] of [[0, 1], [6, 2]] as const) {
      const t = setup({ eidolon })
      t.turn('bronya', () => t.use('bronya', 'skill', 'dps'))
      expect(t.has('dps', BRONYA_SKILL)).toBe(true)
      expect(t.given('bronya', 'dps').characterConditionals).toMatchObject({ skillBuff: true })
      expect(t.given('bronya', 'sup').characterConditionals).toMatchObject({ skillBuff: false })
      for (let i = 1; i < turns; i++) {
        t.turn('dps')
        expect(t.has('dps', BRONYA_SKILL)).toBe(true)
      }
      t.turn('dps')
      expect(t.has('dps', BRONYA_SKILL)).toBe(false)
    }
  })
  it('on herself the casting turn does not count it down', () => {
    const t = setup()
    t.turn('bronya', () => t.use('bronya', 'skill', 'bronya'))
    expect(t.has('bronya', BRONYA_SKILL)).toBe(true)
    expect(t.mine('bronya').characterConditionals).toMatchObject({ skillBuff: true })
    t.turn('bronya')
    expect(t.has('bronya', BRONYA_SKILL)).toBe(false)
  })
})

describe('Bronya: E1', () => {
  it('gives the expected Skill Point, with its 1-turn cooldown: 0.5, then 0.25, then 0.375', () => {
    const t = setup({ eidolon: 1 }, { start: { energy: 0, skillPoints: 4, techniques: false } })
    const after: number[] = []
    for (let i = 0; i < 3; i++) {
      t.turn('bronya', () => t.use('bronya', 'skill', 'bronya'))
      after.push(t.battle.skillPoints)
    }
    expect(after).toEqual([3.5, 2.75, 2.125])
  })
  it('not at E0', () => {
    const t = setup()
    t.use('bronya', 'skill', 'dps')
    expect(t.battle.skillPoints).toBe(2)
  })
})

describe('Bronya: E2', () => {
  it('gives the target SPD +30% once it has acted, until the end of its next turn', () => {
    const t = setup({ eidolon: 2 })
    t.turn('bronya', () => t.use('bronya', 'skill', 'dps'))
    expect(t.has('dps', BRONYA_E2)).toBe(false)
    t.turn('dps', () => t.use('dps', 'basic'))
    expect(t.battle.timeline.spd('dps')).toBeCloseTo(130)
    expect(t.given('bronya', 'dps').characterConditionals).toMatchObject({ e2SkillSpdBuff: true })
    t.turn('dps')
    expect(t.has('dps', BRONYA_E2)).toBe(false)
  })
  it('an Ultimate is taking action, a follow-up and a trigger are not', () => {
    const t = setup({ eidolon: 2 })
    t.use('bronya', 'skill', 'dps')
    t.use('dps', 'followUp')
    t.use('dps', 'trigger')
    expect(t.has('dps', BRONYA_E2)).toBe(false)
    t.use('dps', 'ultimate')
    expect(t.has('dps', BRONYA_E2)).toBe(true)
  })
  it('on herself the Skill is that action', () => {
    const t = setup({ eidolon: 2 })
    t.turn('bronya', () => t.use('bronya', 'skill', 'bronya'))
    expect(t.battle.timeline.spd('bronya')).toBeCloseTo(156)
  })
  it('not at E1', () => {
    const t = setup({ eidolon: 1 })
    t.use('bronya', 'skill', 'dps')
    t.use('dps', 'basic')
    expect(t.has('dps', BRONYA_E2)).toBe(false)
  })
})

describe('Bronya: Ultimate', () => {
  const ult = (t: ReturnType<typeof setup>) => {
    t.battle.party.setEnergy('bronya', 120)
    t.use('bronya', 'ultimate')
  }
  it('needs 120 energy, leaves 5, buffs everyone', () => {
    const t = setup({}, { stats: { bronya: { cd: 1.5 } } })
    expect(t.battle.member('bronya').instance.actions.ultimate!.canUse()).toBe(false)
    ult(t)
    expect(t.energy('bronya')).toBe(5)
    for (const key of ['bronya', 'dps', 'sup']) expect(t.has(key, BRONYA_ULT)).toBe(true)
    expect(t.given('bronya', 'dps').characterConditionals).toMatchObject({ ultBuff: true, teammateCDValue: 1.5 })
    // Herself: Fribbels' switch off, ATK +55% and CRIT DMG 16% of 150% + 20% = 44% injected, on the unconvertible companion too.
    const mine = t.mine('bronya')
    expect(mine.characterConditionals).toMatchObject({ ultBuff: false })
    expect(injectedSum(mine.injectedBuffs, 'ATK_PERCENT')).toBeCloseTo(0.55)
    expect(injectedSum(mine.injectedBuffs, 'CRIT_DMG')).toBeCloseTo(0.44)
    expect(injectedSum(mine.injectedBuffs, 'UNCONVERTIBLE_CRIT_DMG')).toBeCloseTo(0.44)
  })
  it('keeps the CRIT DMG read at the cast, and a second Ultimate does not read its own buff', () => {
    const stats = { bronya: { cd: 1.5 } }
    const t = setup({}, { stats })
    ult(t)
    stats.bronya.cd = 2
    expect(t.given('bronya', 'dps').characterConditionals).toMatchObject({ teammateCDValue: 1.5 })
    ult(t)
    expect(t.given('bronya', 'dps').characterConditionals!.teammateCDValue).toBeCloseTo(2)
  })
  it('above the slider\'s 400% the rest is injected', () => {
    const t = setup({}, { stats: { bronya: { cd: 5 } } })
    ult(t)
    const given = t.given('bronya', 'dps')
    expect(given.characterConditionals).toMatchObject({ teammateCDValue: 4 })
    expect(injectedSum(given.injectedBuffs, 'CRIT_DMG')).toBeCloseTo(0.16)
    expect(injectedSum(given.injectedBuffs, 'UNCONVERTIBLE_CRIT_DMG')).toBeCloseTo(0.16)
  })
  it('lasts 2 turns, the turn it is applied in included', () => {
    const t = setup()
    t.turn('bronya', () => ult(t))
    t.turn('dps')
    expect(t.has('dps', BRONYA_ULT)).toBe(true)
    t.turn('bronya')
    expect(t.has('bronya', BRONYA_ULT)).toBe(false)
    t.turn('dps')
    expect(t.has('dps', BRONYA_ULT)).toBe(false)
  })
})

describe('Bronya: E4', () => {
  const run = (seat: Partial<Seat> = {}, options: Parameters<typeof makeBattle>[1] = {}) => setup({ eidolon: 4, ...seat }, options)
  const followUps = (t: ReturnType<typeof setup>) => t.actions.filter((a) => a.actor === 'bronya' && a.kind === 'followUp').length

  it('follows an ally\'s Basic ATK for 80% of hers, 30 toughness, +5 energy, once per turn of hers', () => {
    const t = run()
    t.turn('dps', () => t.use('dps', 'basic'))
    expect(followUps(t)).toBe(1)
    expect(t.dealt.at(-1)).toMatchObject({ ability: 'FUA' })
    expect(t.dealt.at(-1)!.scaling).toBeCloseTo(0.8)
    expect(t.energy('bronya')).toBe(5)
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(profile.toughness - 30)
    t.turn('sup', () => t.use('sup', 'basic'))
    expect(followUps(t)).toBe(1)
    t.turn('bronya')
    t.turn('dps', () => t.use('dps', 'basic'))
    expect(followUps(t)).toBe(2)
  })
  it('splits over the enemies an AoE Basic hit', () => {
    const t = run({}, { enemyCount: 2 })
    t.turn('dps', () => t.use('dps', 'aoeBasic'))
    const fua = t.dealt.filter((d) => d.ability === 'FUA')
    expect(fua.map((d) => Number(d.scaling!.toFixed(3)))).toEqual([0.4, 0.4])
  })
  it('not on her own Basic, on an Ultimate, outside an ally\'s turn, in her own turn, or below E4', () => {
    const t = run()
    t.turn('bronya', () => {
      t.use('bronya', 'basic')
      t.use('dps', 'basic')
    })
    t.turn('dps', () => {
      t.use('dps', 'ultimate')
      t.use('bronya', 'basic')
    })
    t.use('dps', 'basic')
    expect(followUps(t)).toBe(0)
    const e3 = run({ eidolon: 3 })
    e3.turn('dps', () => e3.use('dps', 'basic'))
    expect(followUps(e3)).toBe(0)
  })
  it('only against Wind Weakness', () => {
    const t = run({}, { weaknesses: ['Fire'] })
    t.turn('dps', () => t.use('dps', 'basic'))
    expect(followUps(t)).toBe(0)
  })
})

describe('Bronya: traces, technique and levels', () => {
  it('B2: DEF for 2 turns at the start; technique ATK only with techniques on', () => {
    const t = setup()
    t.start()
    expect(t.has('dps', BRONYA_DEF)).toBe(true)
    expect(t.has('dps', BRONYA_TECHNIQUE)).toBe(false)
    t.turn('dps')
    expect(t.has('dps', BRONYA_DEF)).toBe(true)
    t.turn('dps')
    expect(t.has('dps', BRONYA_DEF)).toBe(false)
    const on = setup()
    on.start(true)
    expect(on.given('bronya', 'dps').characterConditionals).toMatchObject({ techniqueBuff: true, battleStartDefBuff: true })
    on.turn('dps')
    on.turn('dps')
    expect(on.has('dps', BRONYA_TECHNIQUE)).toBe(false)
  })
  it('B3: all allies +10% DMG while she stands; B1 cancels Fribbels\' CRIT Rate when locked', () => {
    const t = setup()
    expect(t.given('bronya', 'dps').characterConditionals).toMatchObject({ teamDmgBuff: true })
    expect(t.mine('bronya').injectedBuffs).toBeUndefined()
    t.battle.party.takeDamage('bronya', 2e6, 'bronya')
    expect(t.given('bronya', 'dps').characterConditionals).toMatchObject({ teamDmgBuff: false })
    const locked = setup({ levels: { character: '1101', majorTraces: [false, false, false] } })
    locked.start()
    expect(locked.has('dps', BRONYA_DEF)).toBe(false)
    expect(locked.given('bronya', 'dps').characterConditionals).toMatchObject({ teamDmgBuff: false })
    expect(injectedSum(locked.mine('bronya').injectedBuffs, 'CRIT_RATE', 'BASIC')).toBe(-1)
  })
  it('lower levels are injected as differences from the maximum', () => {
    const t = setup({ levels: { character: '1101', abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } } }, { stats: { bronya: { cd: 2 } } })
    t.turn('bronya', () => {
      const before = t.battle.timeline.gauge('bronya')
      t.use('bronya', 'basic')
      expect(before - t.battle.timeline.gauge('bronya')).toBeCloseTo(1500)
    })
    expect(t.dealt[0]!.scaling).toBeCloseTo(0.5)
    t.use('bronya', 'skill', 'dps')
    t.battle.party.setEnergy('bronya', 120)
    t.use('bronya', 'ultimate')
    const given = t.given('bronya', 'dps')
    // Skill 33% instead of 66%; Ultimate ATK 33% instead of 55%; CRIT DMG 12% of 200% + 12% instead of 16% + 20%.
    expect(injectedSum(given.injectedBuffs, 'DMG_PERCENT')).toBeCloseTo(0.33 - 0.66)
    expect(injectedSum(given.injectedBuffs, 'ATK_PERCENT')).toBeCloseTo(0.33 - 0.55)
    expect(injectedSum(given.injectedBuffs, 'CRIT_DMG')).toBeCloseTo((0.12 - 0.16) * 2 + (0.12 - 0.2))
    expect(injectedSum(t.mine('bronya').injectedBuffs, 'ATK_PERCENT')).toBeCloseTo(0.33)
  })
})
