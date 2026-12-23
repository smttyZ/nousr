import { describe, expect, it } from 'vitest'
import { EXTRA_ABILITY } from '../kernel/types'
import { Tingyun, TINGYUN_B1_SPD, TINGYUN_BENEDICTION, TINGYUN_E1_SPD, TINGYUN_ULT, tingyunScalings } from './tingyun'
import { injectedSum, makeBattle, profile, stubKit } from './supportTestKit'
import type { FakeStats, Seat } from './supportTestKit'

type Options = NonNullable<Parameters<typeof makeBattle>[1]>

/** Tingyun (first to act) with ATK 1500, and two stubs with base ATK 1000 (ATK 1500). */
function setup(seat: Partial<Seat> = {}, options: Options = {}) {
  return makeBattle(
    [
      { key: 'tingyun', kit: Tingyun, speed: 120, ...seat },
      { key: 'dps', kit: stubKit(), speed: 100 },
      { key: 'sup', kit: stubKit({ maxEnergy: 0 }), speed: 80 },
    ],
    options,
  )
}
/** The Additional DMG hits dealt, as [attacker, multiple]. */
const extras = (t: ReturnType<typeof setup>) => t.dealt.filter((d) => d.ability === EXTRA_ABILITY).map((d) => [d.attacker, Number(d.scaling!.toFixed(4))])
const share = (t: ReturnType<typeof setup>, key = 'dps') => t.given('tingyun', key).characterConditionals!.teammateAtkBuffValue

describe('Tingyun: numbers', () => {
  it('by eidolon: E3 Ultimate and Basic ATK, E5 Skill and Talent', () => {
    expect(tingyunScalings(0)).toEqual({ basic: 1, atkShare: 0.5, atkCap: 0.25, benediction: 0.4, talent: 0.6, ultDmg: 0.5 })
    expect(tingyunScalings(3)).toEqual({ basic: 1.1, atkShare: 0.5, atkCap: 0.25, benediction: 0.4, talent: 0.6, ultDmg: 0.56 })
    expect(tingyunScalings(5)).toEqual({ basic: 1.1, atkShare: 0.55, atkCap: 0.27, benediction: 0.44, talent: 0.66, ultDmg: 0.56 })
  })
})

describe('Tingyun: Basic ATK and traces', () => {
  it('+20 energy, +1 SP, 30 toughness', () => {
    const t = setup()
    t.use('tingyun', 'basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy('tingyun')).toBe(20)
    expect(t.dealt[0]).toMatchObject({ ability: 'BASIC', scaling: 1 })
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(profile.toughness - 30)
  })
  it('B3: 5 energy at the start of her turn only', () => {
    const t = setup()
    t.turn('tingyun')
    expect(t.energy('tingyun')).toBe(5)
    t.turn('dps')
    expect(t.energy('tingyun')).toBe(5)
  })
  it('B1: SPD +20% from her Skill until her next turn starts', () => {
    const t = setup()
    t.turn('tingyun', () => t.use('tingyun', 'skill', 'dps'))
    expect(t.battle.timeline.spd('tingyun')).toBeCloseTo(144)
    expect(t.mine('tingyun').characterConditionals).toMatchObject({ skillSpdBuff: true })
    t.turn('tingyun', () => expect(t.has('tingyun', TINGYUN_B1_SPD)).toBe(false))
  })
  it('locked traces: no energy, no SPD, and Fribbels\' B2 cancelled', () => {
    const t = setup({ levels: { character: '1202', majorTraces: [false, false, false] } })
    t.turn('tingyun', () => t.use('tingyun', 'skill', 'dps'))
    expect(t.energy('tingyun')).toBe(30)
    expect(t.has('tingyun', TINGYUN_B1_SPD)).toBe(false)
    expect(injectedSum(t.mine('tingyun').injectedBuffs, 'DMG_PERCENT', 'BASIC')).toBeCloseTo(-0.4)
    expect(setup().mine('tingyun').injectedBuffs).toBeUndefined()
  })
  it('technique: 50 energy, only with techniques on', () => {
    const off = setup()
    off.start(false)
    expect(off.energy('tingyun')).toBe(0)
    const on = setup()
    on.start(true)
    expect(on.energy('tingyun')).toBe(50)
  })
})

describe('Tingyun: the Talent needs an attack', () => {
  it('her Skill and Ultimate do not make the holder attack', () => {
    const t = setup()
    const attacks: string[] = []
    t.battle.timeline.bus.on('attackResolved', (a) => attacks.push(a.attacker))
    t.use('tingyun', 'skill', 'dps')
    t.battle.party.setEnergy('tingyun', 130)
    t.use('tingyun', 'ultimate', 'dps')
    expect(attacks).toEqual([])
  })
})

describe('Tingyun: Skill', () => {
  it('50% of the ally\'s base ATK, capped at 25% of hers', () => {
    // Base 1000 wants 500; her ATK 1500 allows 375: a share of 0.375.
    const capped = setup()
    capped.use('tingyun', 'skill', 'dps')
    expect(capped.battle.skillPoints).toBe(2)
    expect(capped.energy('tingyun')).toBe(30)
    expect(share(capped)).toBeCloseTo(0.375)
    // Her ATK 5000 allows 1250: the share stays at 0.5.
    const free = setup({}, { stats: { tingyun: { flatAtk: 4000 } } })
    free.use('tingyun', 'skill', 'dps')
    expect(share(free)).toBeCloseTo(0.5)
  })
  it('measures base ATK even for an ally that converts ATK into ATK', () => {
    const t = setup({}, { stats: { tingyun: { flatAtk: 4000 }, dps: { atkConversion: 0.228 } } })
    t.use('tingyun', 'skill', 'dps')
    expect(share(t)).toBeCloseTo(0.5)
    const capped = setup({}, { stats: { dps: { atkConversion: 0.228 } } })
    capped.use('tingyun', 'skill', 'dps')
    expect(share(capped)).toBeCloseTo(0.375)
  })
  it('is fixed at the cast', () => {
    const stats: Record<string, Partial<FakeStats>> = { tingyun: { flatAtk: 500 } }
    const t = setup({}, { stats })
    t.use('tingyun', 'skill', 'dps')
    stats.tingyun!.flatAtk = 9000
    t.battle.timeline.modifiers.apply({ id: 'x', target: 'tingyun', source: 'tingyun' })
    expect(share(t)).toBeCloseTo(0.375)
  })
  it('only the latest target holds it', () => {
    const t = setup()
    t.use('tingyun', 'skill', 'dps')
    t.use('tingyun', 'skill', 'sup')
    expect(t.has('dps', TINGYUN_BENEDICTION)).toBe(false)
    expect(t.given('tingyun', 'dps')).toMatchObject({ characterConditionals: { benedictionBuff: false, teammateAtkBuffValue: 0 } })
    expect(t.given('tingyun', 'dps').extraHits).toBeUndefined()
    expect(t.given('tingyun', 'sup')).toMatchObject({ characterConditionals: { benedictionBuff: true } })
  })
  it('lasts 3 turns of the holder', () => {
    const t = setup()
    t.turn('tingyun', () => t.use('tingyun', 'skill', 'dps'))
    t.turn('dps')
    t.turn('dps')
    expect(t.battle.member('tingyun').instance.quantities!.benediction_turns_left!()).toBe(1)
    t.turn('dps')
    expect(t.has('dps', TINGYUN_BENEDICTION)).toBe(false)
  })
  it('on herself: flat ATK injected, the casting turn not counted', () => {
    const t = setup()
    t.turn('tingyun', () => t.use('tingyun', 'skill', 'tingyun'))
    expect(t.battle.member('tingyun').instance.quantities!.benediction_turns_left!()).toBe(3)
    // Her base 1000, ATK 1500: 375 flat, and Fribbels' own switch off.
    const mine = t.mine('tingyun')
    expect(injectedSum(mine.injectedBuffs, 'ATK')).toBeCloseTo(375)
    expect(mine.characterConditionals).toMatchObject({ benedictionBuff: false })
    expect(mine.extraHits).toHaveLength(1)
  })
  it('refuses a bad target, and needs a Skill Point', () => {
    const t = setup({}, { start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(t.battle.member('tingyun').instance.actions.skill!.canUse()).toBe(false)
    expect(() => t.use('tingyun', 'skill')).toThrow(/needs a target/)
    expect(() => t.use('tingyun', 'ultimate', 'nobody')).toThrow(/not an ally/)
  })
})

describe('Tingyun: Benediction\'s Additional DMG and the Talent', () => {
  it('40% after each attack of the holder; the Talent\'s 60% when Tingyun attacks', () => {
    const t = setup()
    t.use('tingyun', 'skill', 'dps')
    t.use('dps', 'basic')
    t.use('dps', 'followUp')
    expect(extras(t)).toEqual([['dps', 0.4], ['dps', 0.4]])
    t.use('tingyun', 'basic')
    expect(extras(t).slice(2)).toEqual([['dps', 0.6]])
  })
  it('nothing for a non-attack, a trigger, or an ally without it', () => {
    const t = setup()
    t.use('tingyun', 'basic')
    t.use('tingyun', 'skill', 'dps')
    t.use('dps', 'nothing')
    t.use('dps', 'trigger')
    t.use('sup', 'basic')
    expect(extras(t)).toEqual([])
  })
  it('one random enemy among those hit, split evenly', () => {
    const t = setup({}, { enemyCount: 5 })
    t.use('tingyun', 'skill', 'dps')
    t.use('dps', 'aoeBasic')
    expect(extras(t)).toEqual(Array.from({ length: 5 }, () => ['dps', 0.08]))
  })
  it('holding it herself she does both', () => {
    const t = setup()
    t.use('tingyun', 'skill', 'tingyun')
    t.use('tingyun', 'basic')
    expect(extras(t).sort()).toEqual([['tingyun', 0.4], ['tingyun', 0.6]])
  })
  it('E5: 44% and 66%; E4 adds 20% to the Skill\'s hit only', () => {
    for (const [eidolon, own, talent] of [[4, 0.6, 0.6], [5, 0.64, 0.66]] as const) {
      const t = setup({ eidolon })
      t.use('tingyun', 'skill', 'dps')
      t.use('dps', 'basic')
      t.use('tingyun', 'basic')
      expect(extras(t)).toEqual([['dps', own], ['dps', talent]])
    }
  })
  it('stops when the holder is down', () => {
    const t = setup()
    t.use('tingyun', 'skill', 'dps')
    t.battle.party.takeDamage('dps', 2e6, 'dps')
    expect(t.battle.member('tingyun').instance.quantities!.benediction_turns_left!()).toBe(0)
    t.use('tingyun', 'basic')
    expect(extras(t)).toEqual([])
  })
})

describe('Tingyun: Ultimate and eidolons', () => {
  const ult = (t: ReturnType<typeof setup>, target: string) => {
    t.battle.party.setEnergy('tingyun', 130)
    t.use('tingyun', 'ultimate', target)
  }
  it('50 energy (E6: 60) that Energy Regeneration Rate does not raise; she gets 5', () => {
    for (const [eidolon, got] of [[0, 50], [6, 60]] as const) {
      const t = makeBattle([{ key: 'tingyun', kit: Tingyun, eidolon }, { key: 'dps', kit: stubKit(), energyRegen: 0.2 }])
      expect(t.battle.member('tingyun').instance.actions.ultimate!.canUse()).toBe(false)
      ult(t, 'dps')
      expect(t.energy('dps')).toBe(got)
      expect(t.energy('tingyun')).toBe(5)
    }
  })
  it('DMG buff: 2 turns, the turn it is applied in included', () => {
    const t = setup()
    t.turn('dps', () => ult(t, 'dps'))
    expect(t.given('tingyun', 'dps').characterConditionals).toMatchObject({ ultDmgBuff: true })
    expect(t.given('tingyun', 'sup').characterConditionals).toMatchObject({ ultDmgBuff: false })
    t.turn('dps')
    expect(t.has('dps', TINGYUN_ULT)).toBe(false)
  })
  it('E1: SPD +20% after the holder\'s Ultimate, until its next turn', () => {
    const t = setup({ eidolon: 1 })
    t.use('tingyun', 'skill', 'dps')
    t.use('dps', 'basic')
    t.use('sup', 'ultimate')
    expect(t.has('dps', TINGYUN_E1_SPD)).toBe(false)
    t.use('dps', 'ultimate')
    expect(t.battle.timeline.spd('dps')).toBeCloseTo(120)
    expect(t.given('tingyun', 'dps').characterConditionals).toMatchObject({ ultSpdBuff: true })
    t.turn('dps', () => expect(t.has('dps', TINGYUN_E1_SPD)).toBe(false))
    const e0 = setup()
    e0.use('tingyun', 'skill', 'dps')
    e0.use('dps', 'ultimate')
    expect(e0.has('dps', TINGYUN_E1_SPD)).toBe(false)
  })
  it('lower levels', () => {
    const t = setup({ levels: { character: '1202', abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } } }, { stats: { tingyun: { flatAtk: 9000 } } })
    t.use('tingyun', 'skill', 'dps')
    // 25% of base ATK, not 50%.
    expect(share(t)).toBeCloseTo(0.25)
    ult(t, 'dps')
    expect(injectedSum(t.given('tingyun', 'dps').injectedBuffs, 'DMG_PERCENT')).toBeCloseTo(0.2 - 0.5)
    t.use('dps', 'basic')
    t.use('tingyun', 'basic')
    expect(extras(t)).toEqual([['dps', 0.2], ['dps', 0.3]])
    expect(t.dealt.find((d) => d.attacker === 'tingyun')!.scaling).toBeCloseTo(0.5)
    const cap = setup({ levels: { character: '1202', abilities: { skill: 1 } } })
    cap.use('tingyun', 'skill', 'dps')
    // 15% of her 1500 is 225 on base 1000.
    expect(share(cap)).toBeCloseTo(0.225)
  })
})
