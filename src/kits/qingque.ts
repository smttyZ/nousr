import type { Battle, HitPart, Member } from '../battle/battle'
import type { TurnInfo } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitAction, KitInstance } from './kit'

/**
 * Qingque (1201), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1201`), the ability script
 * (`ability-script.mjs 1201`) and Fribbels' `conditionals/character/1200/Qingque.ts`. Erudition, Quantum, 140 energy.
 *
 * - Talent: every ally turn start draws 1 tile of 3 suits (at most 4 held). At her own turn start, 4 of one suit are consumed:
 *   "Hidden Hand": no Skill, ATK +72% (79.2% at E3), Basic ATK becomes "Cherry on Top!", which ends the state.
 * - Basic ATK "Flower Pick": tosses 1 tile of the suit with the fewest, 100% (110% at E5), +1 SP, +20 energy, toughness 30.
 * - "Cherry on Top!": 240% / 100% adjacent (264% / 110%), +20 energy, no SP, toughness 60 / 30.
 * - Skill: -1 SP, draws 2, DMG +28% (30.8%) until the turn ends, up to 4 stacks. The turn goes on.
 * - Ultimate (140 energy, +5): 200% AoE (216% at E3), toughness 60, then 4 tiles of one suit.
 * - B1: the first Skill of the battle restores 1 SP. B2: each Skill stack +10% more. B3: SPD +10% for 1 turn after
 *   "Cherry on Top!". Technique: draws 2 at the start of battle.
 * - E1: Ultimate DMG +10% (Fribbels). E2: +1 energy per draw. E4: each Skill has a 24% chance of "Self-Sufficer" until the turn
 *   ends; her Basic ATK then launches a Follow-Up ATK of 100% of its DMG. E6: +1 SP after "Cherry on Top!".
 *
 * The random draws are not rolled. The kit keeps the exact probability of every state (tiles per suit, Hidden Hand or not,
 * Skill uses this turn) and prices an attack once per (Hidden Hand, stacks) group, multiple and toughness times its chance.
 *
 * Policy actions: `skill` draws until Hidden Hand or out of Skill Points, then attacks; `skill_1`, `skill_2`, `skill_3` draw at
 * most that many times; `basic` attacks without drawing. A branch already in Hidden Hand stops drawing. Each draw is one Skill
 * action. Skill Points spent are the probability still drawing, so the team's count can be fractional; a draw is taken only
 * when that whole amount is there.
 *
 * Readings taken from the script:
 * - Draw odds 33% / 33.5% / 33.5%. At 4 tiles with four of a suit nothing happens; otherwise a fifth is added and 1 tile of the
 *   smallest suit held is discarded, ties even. The Basic ATK's toss is the same, but with one tile of each suit the odds are
 *   34% / 33% / 33%.
 * - Four of a suit turns into Hidden Hand at her own turn start and at the end of her Skill's draws.
 * - The Ultimate gives Hidden Hand itself, after its damage (the text says it "obtains 4 jade tiles of the same suit").
 * - E2 gives energy for every draw, Hidden Hand or not.
 * - The E4 Follow-Up comes after Hidden Hand is removed, so it has no Talent ATK, and keeps the Skill stacks.
 *
 * Approximations: Skill Points and the B1 recovery are expected values (B1 as if turns were independent). The B3 SPD is
 * scaled by the chance of "Cherry on Top!". An action that happens in only some branches (a later draw, the E4 Follow-Up)
 * still counts as a whole action for "after using a Skill / a Follow-Up ATK" effects. An attack is one kernel attack per
 * group, which effects that count attack calls (not actions) see as several.
 *
 * IN-GAME CHECK: does an ally's extra turn draw a tile? Built: no.
 *
 * NOT MODELLED:
 * - An Ultimate between her Skills and her attack (in game it keeps the stacks and enhances the Basic ATK).
 */

const MAX_ENERGY = 140
const ATTACK_ENERGY = 20
const ULT_ENERGY = 5
const E2_ENERGY = 1
const DRAWS_PER_SKILL = 2
const MAX_STACKS = 4
const HAND = 4
/** Wan, Tong, Tiao. */
const DRAW_ODDS = [0.33, 0.335, 0.335] as const
/** The script's toss with one tile of each suit. */
const THREE_WAY_TOSS = [0.34, 0.33, 0.33] as const
const E4_CHANCE = 0.24
const B2_DMG = 0.1
const B3_SPD = 0.1
const B3_TURNS = 1

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ENHANCED = 60
const TOUGHNESS_ADJACENT = 30
const TOUGHNESS_ULT = 60

const EPS = 1e-9

export const B3_MODIFIER = 'qingque.winning_hand'

type Tiles = readonly [number, number, number]
interface State {
  tiles: Tiles
  hidden: boolean
  /** Skill uses this turn. */
  used: number
  p: number
}
/** What one attack is priced in. */
interface Group { hidden: boolean, stacks: number, p: number }

const NONE: Tiles = [0, 0, 0]
const plus = (tiles: Tiles, suit: number, n: number): Tiles => tiles.map((c, i) => (i === suit ? c + n : c)) as unknown as Tiles
const fourOfAKind = (tiles: Tiles) => tiles.includes(HAND)

/** Removes 1 tile of the smallest suit held: every way it can go, with its chance. */
function dropSmallest(tiles: Tiles, threeWay: readonly number[] | undefined): [Tiles, number][] {
  const held = [0, 1, 2].filter((i) => tiles[i]! > 0)
  if (held.length === 0) return [[tiles, 1]]
  const min = Math.min(...held.map((i) => tiles[i]!))
  const tied = held.filter((i) => tiles[i] === min)
  return tied.map((i) => [plus(tiles, i, -1), tied.length === 3 && threeWay ? threeWay[i]! : 1 / tied.length])
}

function drawn(tiles: Tiles): [Tiles, number][] {
  const count = tiles[0] + tiles[1] + tiles[2]
  if (count < HAND) return DRAW_ODDS.map((odds, suit) => [plus(tiles, suit, 1), odds])
  if (fourOfAKind(tiles)) return [[tiles, 1]]
  return DRAW_ODDS.flatMap((odds, suit) => dropSmallest(plus(tiles, suit, 1), undefined).map(([after, p]): [Tiles, number] => [after, odds * p]))
}

/** The script's toss does nothing with four of a suit. */
const tossed = (tiles: Tiles): [Tiles, number][] => (fourOfAKind(tiles) ? [[tiles, 1]] : dropSmallest(tiles, THREE_WAY_TOSS))

/** Ability numbers by eidolon (E3: Ultimate and Talent; E5: Skill and Basic ATK). */
export function qingqueScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l5 ? 1.1 : 1,
    enhanced: l5 ? 2.64 : 2.4,
    adjacent: l5 ? 1.1 : 1,
    ult: l3 ? 2.16 : 2,
    talentAtk: l3 ? 0.792 : 0.72,
    stackDmg: l5 ? 0.308 : 0.28,
  }
}

export const Qingque: Kit = {
  characterId: '1201',
  path: 'Erudition',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = qingqueScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '120101', 0),
      enhanced: max.enhanced * lv.ratio('basic', '120108', 0),
      adjacent: max.adjacent * lv.ratio('basic', '120108', 1),
      ult: max.ult * lv.ratio('ult', '120103', 0),
    }
    const atkDelta = lv.delta('talent', '120104', 0)
    const stackDelta = lv.delta('skill', '120102', 1) - (lv.major(2) ? 0 : B2_DMG)
    const talentAtk = max.talentAtk + atkDelta
    const stackDmg = max.stackDmg + lv.delta('skill', '120102', 1) + (lv.major(2) ? B2_DMG : 0)

    let states: State[] = [{ tiles: NONE, hidden: false, used: 0, p: 1 }]
    /** The chance B1 has not restored its Skill Point yet. */
    let b1Left = 1
    /** The group being priced, while one of her attacks runs. */
    let pricing: { hidden: boolean, stacks: number } | undefined

    const standing = () => !party.get(me).downed

    /** Replaces the states by `next`, adding up equal ones. */
    const merge = (next: State[]) => {
      const byKey = new Map<string, State>()
      for (const state of next) {
        if (!(state.p > 0)) continue
        const key = `${state.tiles.join()}|${state.hidden}|${state.used}`
        const same = byKey.get(key)
        if (same) same.p += state.p
        else byKey.set(key, { ...state })
      }
      states = [...byKey.values()]
    }
    const each = (change: (state: State) => State[]) => merge(states.flatMap(change))
    const sum = (value: (state: State) => number) => states.reduce((n, state) => n + state.p * value(state), 0)
    const stacksOf = (state: State) => Math.min(MAX_STACKS, state.used)
    const hiddenChance = () => sum((state) => (state.hidden ? 1 : 0))

    /** One draw of the Talent in every branch that is not in Hidden Hand (a draw there changes nothing). */
    const draw = (state: State): State[] =>
      state.hidden ? [state] : drawn(state.tiles).map(([tiles, p]) => ({ ...state, tiles, p: state.p * p }))
    const enterHiddenHand = (state: State): State => (!state.hidden && fourOfAKind(state.tiles) ? { ...state, tiles: NONE, hidden: true } : state)
    const e2Energy = (draws: number) => {
      if (e >= 2) party.gainEnergy(me, E2_ENERGY * draws)
    }

    timeline.bus.on('turnStart', (turn: TurnInfo) => {
      if (!standing() || turn.extra === true || !(turn.unit === me || battle.isAlly(turn.unit))) return
      each(draw)
      e2Energy(1)
      if (turn.unit === me) each((state) => [enterHiddenHand(state)])
    })
    timeline.bus.on('turnEnd', (turn: TurnInfo) => {
      if (turn.unit === me) each((state) => [{ ...state, used: 0 }])
    })

    /** The (Hidden Hand, stacks) groups of the states, weighted by `weight`, Hidden Hand ones last. */
    const groups = (weight: (state: State) => number = () => 1): Group[] => {
      const byKey = new Map<string, Group>()
      for (const state of states) {
        const p = state.p * weight(state)
        if (!(p > EPS)) continue
        const key = `${state.hidden}|${stacksOf(state)}`
        const group = byKey.get(key) ?? { hidden: state.hidden, stacks: stacksOf(state), p: 0 }
        group.p += p
        byKey.set(key, group)
      }
      return [...byKey.values()].sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.stacks - b.stacks)
    }

    /**
     * One kernel attack per group. The toughness, an expected value, comes off with the last one, so that every group is
     * priced against the enemy as it was when the attack landed.
     */
    const strike = (ability: string, list: Group[], part: (group: Group, last: boolean) => HitPart, atkBuff: boolean) => {
      list.forEach((group, i) => {
        pricing = { hidden: atkBuff && group.hidden, stacks: group.stacks }
        try {
          battle.attack({ attacker: me, ability, parts: [part(group, i === list.length - 1)] })
        } finally {
          pricing = undefined
        }
      })
    }

    /** A Basic ATK or "Cherry on Top!" part per group, and the same hit again for the E4 Follow-Up. */
    const basicPart = (list: Group[]) => {
      const main = list.reduce((n, g) => n + g.p * (g.hidden ? TOUGHNESS_ENHANCED : TOUGHNESS_BASIC), 0)
      const adjacent = list.reduce((n, g) => n + (g.hidden ? g.p * TOUGHNESS_ADJACENT : 0), 0)
      return (group: Group, last: boolean): HitPart =>
        group.hidden
          ? { shape: 'blast', scaling: s.enhanced * group.p, adjacent: s.adjacent * group.p, hit: 0, ...(last && { toughness: main, adjacentToughness: adjacent }) }
          : { shape: 'single', scaling: s.basic * group.p, hit: 0, ...(last && { toughness: main }) }
    }

    const attack = () => {
      const hidden = hiddenChance()
      const list = groups()
      const sufficer = e >= 4 ? groups((state) => 1 - (1 - E4_CHANCE) ** state.used) : []

      battle.performAction(me, 'basic', 'basic', () => {
        if (1 - hidden > EPS) battle.gainSkillPoints(1 - hidden)
        party.gainEnergy(me, ATTACK_ENERGY)
        each((state) =>
          state.hidden
            ? [{ ...state, hidden: false }]
            : tossed(state.tiles).map(([tiles, p]) => ({ ...state, tiles, p: state.p * p })))
        strike('BASIC', list, basicPart(list), true)
        if (hidden > EPS) {
          if (e >= 6) battle.gainSkillPoints(hidden)
          if (lv.major(3)) {
            modifiers.apply({ id: B3_MODIFIER, target: me, source: me, spdPct: B3_SPD * Math.min(1, hidden), duration: { turns: B3_TURNS, tick: 'turnEnd' } })
          }
        }
      })

      if (sufficer.length === 0 || !standing() || party.isDeparted(me)) return
      battle.performAction(me, 'self_sufficer_follow_up', 'followUp', () => strike('FUA', sufficer, basicPart(sufficer), false))
    }

    /** One use of the Skill in the branches that are not in Hidden Hand, whose chance is `p`. */
    const useSkill = (p: number) =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(Math.min(p, battle.skillPoints))
        if (lv.major(1) && b1Left * p > EPS) {
          battle.gainSkillPoints(b1Left * p)
          b1Left *= 1 - p
        }
        each((state) => {
          if (state.hidden) return [state]
          let next: State[] = [{ ...state, used: state.used + 1 }]
          for (let i = 0; i < DRAWS_PER_SKILL; i++) next = next.flatMap(draw)
          return next.map(enterHiddenHand)
        })
        e2Energy(DRAWS_PER_SKILL * p)
      })

    const canDraw = () => {
      const p = 1 - hiddenChance()
      return p > EPS && battle.skillPoints >= p - EPS
    }

    const skill = (draws: number): KitAction => ({
      kind: 'skill',
      canUse: canDraw,
      use: () => {
        for (let i = 0; i < draws && canDraw(); i++) useSkill(1 - hiddenChance())
        attack()
      },
    })

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: attack },
        skill: skill(Infinity),
        skill_1: skill(1),
        skill_2: skill(2),
        skill_3: skill(3),

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              const list = groups()
              const total = list.reduce((n, g) => n + g.p, 0)
              strike('ULT', list, (group, last) => ({ shape: 'aoe', scaling: s.ult * group.p, hit: 0, ...(last && { toughness: TOUGHNESS_ULT * total }) }), true)
              each((state) => [{ ...state, tiles: NONE, hidden: true }])
            }),
        },
      },

      quantities: {
        hidden_hand: hiddenChance,
        tiles: () => sum((state) => state.tiles[0] + state.tiles[1] + state.tiles[2]),
        skill_stacks: () => sum(stacksOf),
      },

      attackerState: () => {
        // Outside her own attacks (a hit someone else's effect deals with her stats) both buffs are their expected values.
        const atk = pricing ? (pricing.hidden ? atkDelta : 0) : hiddenChance() * talentAtk
        const dmg = pricing ? pricing.stacks * stackDelta : sum(stacksOf) * stackDmg
        const injected: InjectedBuff[] = []
        if (Math.abs(atk) > EPS) injected.push({ stat: 'ATK_PERCENT', value: atk, target: 'self', label: 'Qingque Hidden Hand' })
        if (Math.abs(dmg) > EPS) injected.push({ stat: 'DMG_PERCENT', value: dmg, target: 'self', label: 'Qingque A Scoop of Moon' })
        return {
          characterConditionals: {
            basicEnhanced: pricing?.hidden ?? false,
            // The B3 SPD is a modifier on the timeline.
            basicEnhancedSpdBuff: false,
            skillDmgIncreaseStacks: pricing?.stacks ?? 0,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        each((state) => draw(state).flatMap(draw))
        e2Energy(2)
      },
    }
  },
}
