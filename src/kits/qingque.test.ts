import { describe, expect, it } from 'vitest'
import { Battle, type HitPart, type MemberSetup } from '../battle/battle'
import { battleOf, noBuild, noCone, watch } from '../equipment/setTestKit'
import type { EngineEvents } from '../engine'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels, type MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { B3_MODIFIER, Qingque, qingqueScalings } from './qingque'

/** Per 100% of the multiple every hit is 1,000. */
const kernel: DamageKernel = {
  actionDamage(_request: DamageRequest) {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, ULT: hit, FUA: hit, BREAK: hit })
  },
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const single: HitPart = { shape: 'single', scaling: 1, hit: 0 }
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [single] })),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: noCone, sets: [] },
})

interface Options {
  eidolon?: number
  enemies?: number
  techniques?: boolean
  skillPoints?: number
  levels?: Partial<Pick<MemberLevels, 'abilities' | 'majorTraces'>>
}

const table = loadLevelTable('1201', 0)!

function setup(options: Options = {}) {
  const e = options.eidolon ?? 0
  const levels = maxLevels(table, e)
  const me: MemberSetup = {
    ...member('qq', Qingque, '1201', e),
    ...(options.levels && {
      levels: new LevelView(table, { ...levels, ...options.levels, abilities: { ...levels.abilities, ...options.levels.abilities } }, e),
    }),
  }
  const members = [me, member('a', Ally, 'ally')]
  const policy = members.map((m): Rule => ({ unit: m.key, use: 'basic', when: [] }))
  const battle: Battle = battleOf(members, policy, kernel, {
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: options.techniques ?? false },
    enemyCount: options.enemies ?? 3,
    cycles: 1,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const kit = battle.member('qq').instance
  kit.onBattleStart?.({ techniques: options.techniques ?? false })
  const act = (what: string) => kit.actions[what]!.use()
  const q = (name: string) => kit.quantities![name]!() as number
  const energy = () => battle.party.get('qq').energy
  let serial = 0
  const info = (unit: string, extra = false) => {
    serial += 1
    return { unit, serial, index: serial, at: 0, cycle: 1, ...(extra && { extra: true as const }) }
  }
  const turn = (unit: string, extra = false) => battle.timeline.bus.emit('turnStart', info(unit, extra))
  const end = (unit: string) => battle.timeline.bus.emit('turnEnd', info(unit))
  const tick = (phase: 'turnStart' | 'turnEnd') => battle.timeline.modifiers.tick(info('qq'), phase)
  const ult = () => {
    battle.party.setEnergy('qq', 140)
    act('ultimate')
  }
  const during = (run: () => void) => {
    const from = dealt.length
    run()
    return dealt.slice(from)
  }
  return { battle, kit, act, q, energy, turn, end, tick, ult, info, during, dealt, actions }
}

const total = (list: EngineEvents['damageDealt'][], ability: string) =>
  list.filter((d) => d.attacker === 'qq' && d.ability === ability).reduce((n, d) => n + d.scaling, 0)

/* An exact enumeration of the tiles, written apart from the kit: a hand is a string of W, T and Y. */
type Hands = Map<string, number>
const HIDDEN = 'hidden'
const SUITS = [['W', 0.33], ['T', 0.335], ['Y', 0.335]] as const
const count = (hand: string, suit: string) => [...hand].filter((c) => c === suit).length
const sorted = (hand: string) => [...hand].sort().join('')
const without = (hand: string, suit: string) => sorted(hand.replace(suit, ''))
const map = (hands: Hands, change: (hand: string) => [string, number][]): Hands => {
  const next: Hands = new Map()
  for (const [hand, p] of hands) for (const [after, q] of change(hand)) next.set(after, (next.get(after) ?? 0) + p * q)
  return next
}
const smallest = (hand: string) => {
  const held = SUITS.map(([s]) => s).filter((s) => count(hand, s) > 0)
  const min = Math.min(...held.map((s) => count(hand, s)))
  return held.filter((s) => count(hand, s) === min)
}
const four = (hand: string) => SUITS.some(([s]) => count(hand, s) === 4)
const draw = (hands: Hands) =>
  map(hands, (hand) => {
    if (hand === HIDDEN) return [[hand, 1]]
    if (hand.length < 4) return SUITS.map(([s, p]) => [sorted(hand + s), p])
    if (four(hand)) return [[hand, 1]]
    return SUITS.flatMap(([s, p]) => smallest(hand + s).map((out, _, all): [string, number] => [without(sorted(hand + s), out), p / all.length]))
  })
const toss = (hands: Hands) =>
  map(hands, (hand) => {
    if (hand === HIDDEN) return [['', 1]]
    if (hand === '' || four(hand)) return [[hand, 1]]
    const tied = smallest(hand)
    const odds = tied.length === 3 ? { W: 0.34, T: 0.33, Y: 0.33 } : undefined
    return tied.map((s) => [without(hand, s), odds ? odds[s] : 1 / tied.length])
  })
const convert = (hands: Hands) => map(hands, (hand) => [[hand !== HIDDEN && four(hand) ? HIDDEN : hand, 1]])
const hiddenIn = (hands: Hands) => hands.get(HIDDEN) ?? 0
const tilesIn = (hands: Hands) => [...hands].reduce((n, [hand, p]) => n + (hand === HIDDEN ? 0 : hand.length * p), 0)

describe('the tiles are an exact probability distribution', () => {
  it('matches an enumeration over many draws, conversions and tosses', () => {
    const t = setup()
    let hands: Hands = new Map([['', 1]])
    const steps = ['a', 'a', 'a', 'qq', 'basic', 'a', 'a', 'a', 'qq', 'a', 'a', 'qq', 'basic', 'a', 'a', 'a', 'a', 'a', 'qq']
    for (const step of steps) {
      if (step === 'basic') {
        t.act('basic')
        hands = toss(hands)
      } else {
        t.turn(step)
        hands = draw(hands)
        if (step === 'qq') hands = convert(hands)
      }
      expect(t.q('hidden_hand')).toBeCloseTo(hiddenIn(hands), 12)
      expect(t.q('tiles')).toBeCloseTo(tilesIn(hands), 12)
    }
    expect(t.q('hidden_hand')).toBeGreaterThan(0.1)
  })

  it('tosses from one tile of each suit at the odds 34% / 33% / 33% of the script', () => {
    const t = setup()
    let hands: Hands = new Map([['', 1]])
    for (const step of ['a', 'a', 'a', 'basic', 'a', 'a', 'qq']) {
      if (step === 'basic') {
        t.act('basic')
        hands = toss(hands)
      } else {
        t.turn(step)
        hands = draw(hands)
        if (step === 'qq') hands = convert(hands)
      }
    }
    expect(t.q('hidden_hand')).toBeCloseTo(hiddenIn(hands), 12)
  })

  it('a fourth draw alone does not give Hidden Hand on an ally turn', () => {
    const t = setup()
    for (let i = 0; i < 4; i++) t.turn('a')
    expect(t.q('hidden_hand')).toBe(0)
    t.turn('qq')
    // Already four of a suit (3 * 1/27 of the hands, weighted by the odds) or drawn into it.
    let hands: Hands = new Map([['', 1]])
    for (let i = 0; i < 5; i++) hands = draw(hands)
    expect(t.q('hidden_hand')).toBeCloseTo(hiddenIn(convert(hands)), 12)
    expect(t.q('hidden_hand')).toBeGreaterThan(0)
  })

  it('an extra turn and an enemy turn draw nothing', () => {
    const t = setup()
    t.turn('a', true)
    t.turn(t.battle.primary)
    expect(t.q('tiles')).toBe(0)
  })

  it('Skill: draws 2 per use in the branches without Hidden Hand, spends their probability, B1 gives 1 back once', () => {
    for (const [action, limit] of [['skill_1', 1], ['skill_2', 2], ['skill_3', 3], ['skill', Infinity]] as const) {
      const t = setup({ skillPoints: 3 })
      // Some Hidden Hand branches to begin with.
      for (let i = 0; i < 6; i++) t.turn('a')
      t.turn('qq')
      let hands: Hands = new Map([['', 1]])
      for (let i = 0; i < 7; i++) hands = draw(hands)
      hands = convert(hands)
      let sp = 3
      let owed = 1
      let uses = 0
      let p = 1 - hiddenIn(hands)
      while (uses < limit && p > 1e-9 && sp >= p - 1e-9) {
        sp = Math.min(5, Math.max(0, sp - p) + owed * p)
        owed *= 1 - p
        hands = convert(draw(draw(hands)))
        uses += 1
        p = 1 - hiddenIn(hands)
      }
      const hidden = hiddenIn(hands)
      // The Basic ATK that ends the action gives a Skill Point where it is not Cherry on Top!.
      sp = Math.min(5, sp + (1 - hidden))
      t.act(action)
      expect(t.actions.filter((a) => a.action === 'skill')).toHaveLength(uses)
      expect(t.battle.skillPoints).toBeCloseTo(sp, 7)
      expect(t.q('hidden_hand')).toBe(0)
      expect(t.q('tiles')).toBeCloseTo(tilesIn(toss(hands)), 7)
    }
  })

  it('cannot Skill without Skill Points or in Hidden Hand', () => {
    const none = setup({ skillPoints: 0 })
    expect(none.kit.actions.skill!.canUse()).toBe(false)
    expect(none.kit.actions.basic!.canUse()).toBe(true)
    const t = setup()
    expect(t.kit.actions.skill!.canUse()).toBe(true)
    t.ult()
    expect(t.kit.actions.skill!.canUse()).toBe(false)
  })

  it('the Technique draws 2, which E2 pays energy for', () => {
    expect(setup({ techniques: true }).q('tiles')).toBe(2)
    expect(setup({ techniques: true }).energy()).toBe(0)
    expect(setup({ techniques: true, eidolon: 2 }).energy()).toBe(2)
    expect(setup().q('tiles')).toBe(0)
  })

  it('E2: 1 energy per draw, by turns and by the Skill', () => {
    const t = setup({ eidolon: 2 })
    t.turn('a')
    expect(t.energy()).toBe(1)
    t.act('skill_1')
    // Two draws, then the Basic ATK's 20.
    expect(t.energy()).toBe(23)
  })
})

describe('attacks', () => {
  it('Flower Pick: 100% (110% from E5), +1 SP, 20 energy, toughness 30', () => {
    for (const [eidolon, multiple] of [[0, 1], [5, 1.1]] as const) {
      const t = setup({ eidolon, skillPoints: 2 })
      const full = t.battle.enemies.toughness(t.battle.primary)
      const hits = t.during(() => t.act('basic'))
      expect(total(hits, 'BASIC')).toBeCloseTo(multiple)
      expect(t.battle.skillPoints).toBe(3)
      expect(t.energy()).toBe(20)
      expect(full - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(30)
    }
  })

  it('Ultimate: 200% (216% from E3) on all, toughness 60, +5 energy, then Hidden Hand', () => {
    for (const enemies of [1, 3, 5]) {
      for (const [eidolon, multiple] of [[0, 2], [3, 2.16]] as const) {
        const t = setup({ eidolon, enemies })
        const full = t.battle.enemies.toughness(t.battle.primary)
        const hits = t.during(() => t.ult())
        expect(total(hits, 'ULT')).toBeCloseTo(enemies * multiple)
        expect(full - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(60)
        expect(t.energy()).toBe(5)
        expect(t.q('hidden_hand')).toBe(1)
        expect(t.q('tiles')).toBe(0)
      }
    }
  })

  it('Cherry on Top!: 240% / 100% (264% / 110% from E5), no SP, toughness 60 / 30, ends Hidden Hand', () => {
    for (const enemies of [1, 3, 5]) {
      for (const [eidolon, main, side] of [[0, 2.4, 1], [5, 2.64, 1.1]] as const) {
        const t = setup({ eidolon, enemies, skillPoints: 2 })
        t.ult()
        const primary = t.battle.primary
        const sides = t.battle.adjacentEnemies(primary)
        const bar = (id: string) => t.battle.enemies.toughness(id)
        const before = [primary, ...sides].map(bar)
        const hits = t.during(() => t.act('basic'))
        expect(total(hits, 'BASIC')).toBeCloseTo(main + sides.length * side)
        expect(t.battle.skillPoints).toBe(eidolon >= 6 ? 3 : 2)
        expect([primary, ...sides].map((id, i) => before[i]! - bar(id))).toEqual([60, ...sides.map(() => 30)])
        expect(t.q('hidden_hand')).toBe(0)
      }
    }
  })

  it('E6 gives the Skill Point back after Cherry on Top!', () => {
    for (const eidolon of [5, 6]) {
      const t = setup({ eidolon, skillPoints: 2 })
      t.ult()
      t.act('basic')
      expect(t.battle.skillPoints).toBe(eidolon === 6 ? 3 : 2)
    }
  })

  it('a part-Hidden Hand attack is both, each multiple and toughness times its chance', () => {
    const t = setup({ enemies: 3 })
    for (let i = 0; i < 6; i++) t.turn('a')
    t.turn('qq')
    const h = t.q('hidden_hand')
    expect(h).toBeGreaterThan(0.05)
    expect(h).toBeLessThan(0.95)
    const primary = t.battle.primary
    const [side] = t.battle.adjacentEnemies(primary)
    const bars = [t.battle.enemies.toughness(primary), t.battle.enemies.toughness(side!)]
    const sp = t.battle.skillPoints
    const state = watch(t.battle, 'qq', () => t.kit.attackerState(primary).characterConditionals!.basicEnhanced)
    const hits = t.during(() => t.act('basic'))
    expect(total(hits, 'BASIC')).toBeCloseTo((1 - h) * 1 + h * (2.4 + 2 * 1), 9)
    expect(bars[0]! - t.battle.enemies.toughness(primary)).toBeCloseTo((1 - h) * 30 + h * 60, 9)
    expect(bars[1]! - t.battle.enemies.toughness(side!)).toBeCloseTo(h * 30, 9)
    expect(t.battle.skillPoints).toBeCloseTo(Math.min(5, sp + 1 - h), 9)
    expect(state[0]).toBe(false)
    expect(state.at(-1)).toBe(true)
    expect(t.battle.timeline.modifiers.spdPct('qq')).toBeCloseTo(0.1 * h, 9)
  })

  it('B3: SPD +10% for 1 turn after Cherry on Top!, counted at turn end; without it none', () => {
    const t = setup()
    t.ult()
    t.act('basic')
    expect(t.battle.timeline.modifiers.spdPct('qq')).toBeCloseTo(0.1)
    t.tick('turnStart')
    expect(t.battle.timeline.modifiers.has('qq', B3_MODIFIER)).toBe(true)
    t.tick('turnEnd')
    expect(t.battle.timeline.modifiers.has('qq', B3_MODIFIER)).toBe(false)
    const locked = setup({ levels: { majorTraces: [true, true, false] } })
    locked.ult()
    locked.act('basic')
    expect(locked.battle.timeline.modifiers.spdPct('qq')).toBe(0)
  })

  it('B3 given during her own turn lasts to the end of her next one', () => {
    const t = setup()
    t.ult()
    const now = t.info('qq')
    const clock = t.battle.timeline as unknown as { active: typeof now | undefined }
    clock.active = now
    t.act('basic')
    clock.active = undefined
    t.battle.timeline.modifiers.tick(now, 'turnEnd')
    expect(t.battle.timeline.modifiers.has('qq', B3_MODIFIER)).toBe(true)
    t.tick('turnEnd')
    expect(t.battle.timeline.modifiers.has('qq', B3_MODIFIER)).toBe(false)
  })

  it('without B1 the first Skill restores nothing', () => {
    const t = setup({ levels: { majorTraces: [false, true, true] }, skillPoints: 2 })
    t.act('skill_1')
    expect(t.battle.skillPoints).toBeCloseTo(2)
    const on = setup({ skillPoints: 2 })
    on.act('skill_1')
    expect(on.battle.skillPoints).toBeCloseTo(3)
    on.act('skill_1')
    expect(on.battle.skillPoints).toBeCloseTo(3)
  })

  it('Skill stacks: 1 per use up to 4, DMG 28% (30.8% from E5) with B2, gone at turn end', () => {
    for (const [eidolon, each, b2] of [[0, 0.28, true], [5, 0.308, true], [0, 0.28, false]] as const) {
      const t = setup({ eidolon, skillPoints: 5, levels: { majorTraces: [true, b2, true] } })
      const primary = t.battle.primary
      const seen = watch(t.battle, 'qq', () => t.kit.attackerState(primary))
      t.act('skill_1')
      expect(seen[0]!.characterConditionals!.skillDmgIncreaseStacks).toBe(1)
      // Fribbels always gives B2's +10% per stack: a locked B2 takes it back.
      const injected = seen[0]!.injectedBuffs?.filter((b) => b.stat === 'DMG_PERCENT') ?? []
      if (b2) expect(injected).toHaveLength(0)
      else expect(injected[0]!.value).toBeCloseTo(-0.1)
      // Outside her attacks the stacks are their expected DMG.
      const outside = t.kit.attackerState(primary).injectedBuffs!.find((b) => b.stat === 'DMG_PERCENT')!
      expect(outside.value).toBeCloseTo(t.q('skill_stacks') * (each + (b2 ? 0.1 : 0)))
      for (let i = 0; i < 5; i++) if (t.kit.actions.skill_1!.canUse()) t.act('skill_1')
      expect(t.q('skill_stacks')).toBeGreaterThan(1)
      expect(t.q('skill_stacks')).toBeLessThan(4 + 1e-9)
      t.end('a')
      expect(t.q('skill_stacks')).toBeGreaterThan(0)
      t.end('qq')
      expect(t.q('skill_stacks')).toBe(0)
    }
  })

  it('outside her attacks the Talent ATK is its expected value (72%, 79.2% from E3)', () => {
    for (const [eidolon, atk] of [[0, 0.72], [3, 0.792]] as const) {
      const t = setup({ eidolon })
      t.ult()
      const buff = t.kit.attackerState(t.battle.primary).injectedBuffs!.find((b) => b.stat === 'ATK_PERCENT')!
      expect(buff.value).toBeCloseTo(atk)
    }
  })

  it('E4: after a Skill, 24% of a Follow-Up of the Basic ATK, without Talent ATK, energy or SP', () => {
    for (const eidolon of [3, 4]) {
      const t = setup({ eidolon })
      t.act('skill_1')
      const fua = t.actions.filter((a) => a.action === 'self_sufficer_follow_up')
      expect(fua).toHaveLength(eidolon === 4 ? 1 : 0)
      expect(total(t.dealt, 'FUA')).toBeCloseTo(eidolon === 4 ? 0.24 : 0)
      // E4 implies E2: 2 draws, 1 energy each.
      expect(t.energy()).toBe(22)
    }
    // With two Skills the chance is 1 - 0.76^2.
    const two = setup({ eidolon: 4, skillPoints: 5 })
    two.act('skill_2')
    // Two draws cannot make four of a kind; the two more of the second Skill do where all four match, and that Follow-Up is the blast.
    const h = 0.33 ** 4 + 2 * 0.335 ** 4
    expect(total(two.dealt, 'FUA')).toBeCloseTo((1 - 0.76 ** 2) * (1 - h + h * (2.4 + 2 * 1)), 10)
    // No Skill, no Follow-Up.
    const none = setup({ eidolon: 4 })
    none.act('basic')
    expect(total(none.dealt, 'FUA')).toBe(0)
  })

  it('the E4 Follow-Up of a Cherry on Top! is priced without the Talent ATK', () => {
    const t = setup({ eidolon: 4, skillPoints: 5 })
    const primary = t.battle.primary
    const seen: [string, boolean][] = []
    t.battle.timeline.bus.on('damageDealt', (d) => seen.push([d.ability, t.kit.attackerState(primary).characterConditionals!.basicEnhanced as boolean]))
    t.act('skill_2')
    expect(seen.some(([ability, on]) => ability === 'BASIC' && on)).toBe(true)
    expect(seen.filter(([ability]) => ability === 'FUA').length).toBeGreaterThan(0)
    expect(seen.filter(([ability]) => ability === 'FUA').every(([, on]) => !on)).toBe(true)
  })

  it('E4 toughness is the expected share', () => {
    const t = setup({ eidolon: 4, enemies: 1 })
    const full = t.battle.enemies.toughness(t.battle.primary)
    t.act('skill_1')
    expect(full - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(30 + 0.24 * 30)
  })

  it('scalings by eidolon', () => {
    expect(qingqueScalings(2)).toEqual({ basic: 1, enhanced: 2.4, adjacent: 1, ult: 2, talentAtk: 0.72, stackDmg: 0.28 })
    expect(qingqueScalings(5)).toEqual({ basic: 1.1, enhanced: 2.64, adjacent: 1.1, ult: 2.16, talentAtk: 0.792, stackDmg: 0.308 })
  })

  it('is level-dependent', () => {
    const t = setup({ levels: { abilities: { basic: 1, skill: 10, ult: 10, talent: 10 } } })
    expect(total(t.during(() => t.act('basic')), 'BASIC')).toBeLessThan(0.99)
  })
})
