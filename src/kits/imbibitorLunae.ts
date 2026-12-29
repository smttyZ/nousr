import type { Battle, HitPart, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Dan Heng • Imbibitor Lunae (1213, Destruction, Imaginary), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1213`),
 * the ability script (`ability-script.mjs 1213`, Avatar_DanHengIL_00_Ability.json) and Fribbels'
 * `conditionals/character/1200/ImbibitorLunae.ts`. Numbers are at the maximum levels for the eidolon (E3, E5); lower levels scale
 * by the level table (K15a).
 *
 * ACTIONS. All four are Basic ATKs (Dracore Libre is "not considered as using a Skill"), so each is one action of kind `basic`:
 * - `basic` (Beneficent Lotus): 2 hits 30/70%, 100% (E3 110%) ATK, +20 energy, +1 SP, toughness 30.
 * - `transcendence`: 3 hits 33/33/34%, 260% (286%), +30, cost 1, toughness 60.
 * - `divine_spear`: 5 hits of 20%, 380% (418%); hits 4-5 also 60% (66%) on the adjacent enemies (half each), +35, cost 2,
 *   toughness 90 / 30.
 * - `fulgurant_leap`: 7 hits 14.2% x6 + 14.8%, 500% (550%); hits 4-7 also 180% (198%) on the adjacent (25% each), +40, cost 3,
 *   toughness 120 / 60.
 * - `skill`: Dracore Libre as far as it can be paid (at least once), then that Basic ATK. It logs as the Basic it became.
 * The cost is paid with Squama Sacrosancta first, then Skill Points; both are announced as `skillPointsChanged`.
 * The hit splits are the script's `HitSplitRatio` / damage factors.
 *
 * - Talent: +1 Righteous Heart after each hit (+10% / 11% DMG each, 6; E1: +2 per hit, 10). "Until the end of his turn" (script:
 *   removed at his turn's end): gained in his turn they go at its end, gained outside it (Ultimate, follow-up) at the end of his next.
 * - Skill: in Divine Spear and Fulgurant Leap, 1 Outroar BEFORE each hit from the 4th (+12% / 13.2% CRIT DMG, 4); gone at the end of
 *   the turn (E4: of the next turn).
 * - Ultimate (140 energy, +5): 3 hits 30/30/40% of 300% (324%), adjacent 140% (151.2%) split the same, toughness 60 / 60, then
 *   2 Squama (E2: 3, and his action advances 100%). Squama holds 3 (Affinitive Eidolon: 4).
 * - Traces: 15 energy at the start of battle; CC resistance (nothing here); +24% CRIT DMG against Imaginary Weakness (Fribbels).
 * - E6: after another ally's Ultimate, +1 stack (3) of +20% Imaginary RES PEN for the next Fulgurant Leap, used up by it.
 * - Affinitive Eidolon (`affinitiveEidolon`): every 5 Skill Points (Squama included) consumed by allies, a Follow-Up ATK once the
 *   action is over: +240% DMG for 3 turns first, then 6 hits (16% x5, 20%) totalling 500% ATK on all enemies, toughness 30,
 *   counted as Basic ATK DMG (Fribbels), then +1 Squama and +5 energy (script). What is over 5 stays counted (script).
 * - Technique: +1 Squama (its own damage is left out, as in every kit).
 *
 * E2's advance during his own turn before he has acted is wasted (as Aglaea's; IN-GAME CHECK).
 *
 * Spend order: the text does not give it and the script keeps Squama in the engine's own per-unit point pool (`BPExChange`), whose
 * order is not in the file. Squama first is what a third-party guide says ("If you enhance while he possess squama sacrosancta
 * stacks, you use one of those stacks instead of a skill point"): https://www.pockettactics.com/honkai-star-rail/imbibitor-lunae
 *
 * IN-GAME CHECK: an Ultimate used in the window right after his own action loses its Righteous Heart at that turn's end here.
 *
 * NOT MODELLED: Crowd Control resistance; the Technique's 120% hit (and the Righteous Heart it might give); Dracore Libre used and
 * then cancelled, or an Ultimate between enhancing and attacking (which cancels the enhancement in the game).
 * A payment made partly with Squama and partly with Skill Points is announced as two consumptions, so a listener that counts
 * consumptions rather than points (Sparkle's holder energy) sees two.
 */

const MAX_ENERGY = 140
const BASIC_ENERGY = [20, 30, 35, 40] as const
const ULT_ENERGY = 5
const FUA_ENERGY = 5
const START_ENERGY = 15

export const SQUAMA_MAX = 3
export const SQUAMA_MAX_AFFINITIVE = 4
const ULT_SQUAMA = 2
const E2_SQUAMA = 1
export const FUA_SP = 5
const FUA_SCALING = 5
const FUA_HITS = [0.16, 0.16, 0.16, 0.16, 0.16, 0.2] as const
const FUA_TOUGHNESS = 30
const FUA_BUFF_TURNS = 3
const OUTROAR_MAX = 4
const OUTROAR_FROM_HIT = 4
const E6_MAX = 3
const EPS = 1e-9

export const RIGHTEOUS = 'dhil.righteous_heart'
export const OUTROAR = 'dhil.outroar'
export const EX_DMG = 'dhil.affinitive_dmg'

/** Share of the whole multiple and toughness each hit of an enhancement level (0-3) deals, to the target and to each neighbour. */
export const HIT_SPLITS: readonly { main: readonly number[], adjacent: readonly number[] }[] = [
  { main: [0.3, 0.7], adjacent: [0, 0] },
  { main: [0.33, 0.33, 0.34], adjacent: [0, 0, 0] },
  { main: [0.2, 0.2, 0.2, 0.2, 0.2], adjacent: [0, 0, 0, 0.5, 0.5] },
  { main: [0.142, 0.142, 0.142, 0.142, 0.142, 0.142, 0.148], adjacent: [0, 0, 0, 0.25, 0.25, 0.25, 0.25] },
]
export const ULT_SPLIT = [0.3, 0.3, 0.4] as const
const TOUGHNESS = [30, 60, 90, 120] as const
const ADJACENT_TOUGHNESS = [0, 0, 30, 60] as const
const TOUGHNESS_ULT = 60
const NAMES = ['basic', 'transcendence', 'divine_spear', 'fulgurant_leap'] as const

/** Multiples at the maximum level for this eidolon. `basic[n]` is the Basic ATK enhanced n times. */
export function imbibitorLunaeScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: [e3 ? 1.1 : 1, e3 ? 2.86 : 2.6, e3 ? 4.18 : 3.8, e3 ? 5.5 : 5] as const,
    adjacent: [0, 0, e3 ? 0.66 : 0.6, e3 ? 1.98 : 1.8] as const,
    ult: e5 ? 3.24 : 3,
    ultAdjacent: e5 ? 1.512 : 1.4,
    righteous: e5 ? 0.11 : 0.1,
    outroar: e3 ? 0.132 : 0.12,
  }
}

export const ImbibitorLunae: Kit = {
  characterId: '1213',
  path: 'Destruction',
  element: 'Imaginary',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const affinitive = self.affinitiveEidolon
    const lv = levelsOf(self)
    const max = imbibitorLunaeScalings(e)
    const basicIds = ['121301', '121308', '121310', '121312'] as const
    const s = {
      basic: max.basic.map((v, n) => v * lv.ratio('basic', basicIds[n]!, 0)),
      adjacent: max.adjacent.map((v, n) => (n >= 2 ? v * lv.ratio('basic', basicIds[n]!, 1) : 0)),
      ult: max.ult * lv.ratio('ult', '121303', 0),
      ultAdjacent: max.ultAdjacent * lv.ratio('ult', '121303', 1),
    }
    const righteousDelta = lv.delta('talent', '121304', 0)
    const outroarDelta = lv.delta('skill', '121302', 0)
    const righteousMax = e >= 1 ? 10 : 6
    const righteousPerHit = e >= 1 ? 2 : 1
    const squamaMax = affinitive ? SQUAMA_MAX_AFFINITIVE : SQUAMA_MAX
    const id = (name: string) => `${name}:${me}`

    let squama = 0
    let e6Stacks = 0
    let consumed = 0
    let firing = false
    let actedThisTurn = false
    /** The enhancement level of the Basic ATK being priced (Fribbels' `basicEnhanced`). */
    let level = 0

    const downed = () => party.get(me).downed
    const stacksOf = (name: string) => timeline.modifiers.get(me, id(name))?.stacks ?? 0

    /** "Until the end of his turn": counts the turn it is gained in, else his next one. */
    const gainStacks = (name: string, n: number, cap: number, turns: number) => {
      timeline.modifiers.apply({
        id: id(name),
        target: me,
        source: me,
        stacks: Math.min(cap, stacksOf(name) + n),
        duration: { turns, tick: 'turnEnd', countApplicationTurn: true },
      })
    }
    const righteousHit = () => gainStacks(RIGHTEOUS, righteousPerHit, righteousMax, 1)
    const gainSquama = (n: number) => {
      squama = Math.min(squamaMax, squama + n)
    }

    const points = () => squama + battle.skillPoints

    /** Squama first, then the team's Skill Points; Squama "is considered equivalent to consuming skill points". */
    const pay = (cost: number) => {
      const fromSquama = Math.min(cost, squama)
      if (fromSquama > 0) {
        squama -= fromSquama
        const now = battle.skillPoints
        timeline.bus.emit('skillPointsChanged', { by: me, amount: -fromSquama, before: now, after: now, overflow: 0 })
      }
      if (cost - fromSquama > EPS) battle.spendSkillPoints(cost - fromSquama, me)
    }

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy`)
      return target
    }

    const enhancedBasic = (n: number, target: UnitId) => {
      battle.performAction(me, NAMES[n]!, 'basic', () => {
        if (n === 0) battle.gainSkillPoints(1)
        else pay(n)
        level = n
        const split = HIT_SPLITS[n]!
        try {
          split.main.forEach((share, i) => {
            if (n >= 2 && i + 1 >= OUTROAR_FROM_HIT) gainStacks(OUTROAR, 1, OUTROAR_MAX, e >= 4 ? 2 : 1)
            const adjacent = split.adjacent[i]!
            const part: HitPart = adjacent > 0
              ? {
                  shape: 'blast',
                  target,
                  hit: 0,
                  scaling: s.basic[n]! * share,
                  adjacent: s.adjacent[n]! * adjacent,
                  toughness: TOUGHNESS[n]! * share,
                  adjacentToughness: ADJACENT_TOUGHNESS[n]! * adjacent,
                }
              : { shape: 'single', target, hit: 0, scaling: s.basic[n]! * share, toughness: TOUGHNESS[n]! * share }
            battle.attack({ attacker: me, ability: 'BASIC', parts: [part] })
            righteousHit()
          })
        } finally {
          level = 0
        }
        // "The next Fulgurant Leap attack": used up by it.
        if (n === 3) e6Stacks = 0
        party.gainEnergy(me, BASIC_ENERGY[n]!)
        actedThisTurn = true
      })
    }

    const ultimate = (target: UnitId) => {
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, 0)
        for (const share of ULT_SPLIT) {
          battle.attack({
            attacker: me,
            ability: 'ULT',
            parts: [{
              shape: 'blast',
              target,
              hit: 0,
              scaling: s.ult * share,
              adjacent: s.ultAdjacent * share,
              toughness: TOUGHNESS_ULT * share,
              adjacentToughness: TOUGHNESS_ULT * share,
            }],
          })
          righteousHit()
        }
        party.gainEnergy(me, ULT_ENERGY)
        gainSquama(ULT_SQUAMA + (e >= 2 ? E2_SQUAMA : 0))
        if (e >= 2 && !downed() && (timeline.activeTurn?.unit !== me || actedThisTurn)) timeline.advance(me, 1)
      })
    }

    const followUp = () => {
      battle.performAction(me, 'affinitive_follow_up', 'followUp', () => {
        consumed -= FUA_SP
        timeline.modifiers.apply({ id: id(EX_DMG), target: me, source: me, duration: { turns: FUA_BUFF_TURNS, tick: 'turnEnd' } })
        for (const share of FUA_HITS) {
          battle.attack({
            attacker: me,
            ability: 'FUA',
            parts: [{ shape: 'aoe', hit: 0, scaling: FUA_SCALING * share, toughness: FUA_TOUGHNESS * share }],
          })
          righteousHit()
        }
        gainSquama(1)
        party.gainEnergy(me, FUA_ENERGY)
      })
    }

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me) actedThisTurn = false
    })

    if (affinitive) {
      timeline.bus.on('skillPointsChanged', ({ amount }) => {
        if (amount < 0) consumed -= amount
      })
      // After the whole action that consumed them (an inner action's end does not count).
      timeline.bus.on('actionUsed', () => {
        if (firing || battle.actionSerialInProgress !== undefined) return
        firing = true
        try {
          while (consumed >= FUA_SP - EPS && !downed() && !party.isDeparted(me)) followUp()
        } finally {
          firing = false
        }
      })
    }

    if (e >= 6) {
      timeline.bus.on('actionUsed', ({ actor, kind }) => {
        if (kind === 'ultimate' && actor !== me && battle.isCharacter(actor)) e6Stacks = Math.min(E6_MAX, e6Stacks + 1)
      })
    }

    const enhancedAction = (n: number) => ({
      kind: 'basic' as const,
      canUse: () => points() >= n - EPS,
      use: (target?: string) => enhancedBasic(n, enemyTarget(target)),
    })

    return {
      actions: {
        basic: enhancedAction(0),
        transcendence: enhancedAction(1),
        divine_spear: enhancedAction(2),
        fulgurant_leap: enhancedAction(3),
        skill: {
          kind: 'basic',
          canUse: () => points() >= 1 - EPS,
          use: (target) => enhancedBasic(Math.min(3, Math.floor(points() + EPS)), enemyTarget(target)),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: (target) => ultimate(enemyTarget(target)),
        },
      },

      quantities: {
        squama: () => squama,
        available_points: points,
        righteous_heart: () => stacksOf(RIGHTEOUS),
        outroar: () => stacksOf(OUTROAR),
        e6_stacks: () => e6Stacks,
        skill_points_counted: () => consumed,
        affinitive_dmg: () => timeline.modifiers.has(me, id(EX_DMG)),
      },

      attackerState: () => {
        const righteous = stacksOf(RIGHTEOUS)
        const outroar = stacksOf(OUTROAR)
        // Fribbels counts each stack at the maximum level for the eidolon.
        const injected: InjectedBuff[] = []
        if (righteousDelta !== 0 && righteous > 0) {
          injected.push({ stat: 'DMG_PERCENT', value: righteousDelta * righteous, target: 'self', label: 'Righteous Heart (level)' })
        }
        if (outroarDelta !== 0 && outroar > 0) {
          injected.push({ stat: 'CRIT_DMG', value: outroarDelta * outroar, target: 'self', label: 'Outroar (level)' })
        }
        return {
          characterConditionals: {
            basicEnhanced: level,
            skillOutroarStacks: outroar,
            talentRighteousHeartStacks: righteous,
            e6ResPenStacks: e >= 6 ? e6Stacks : 0,
            ex1DmgBuff: timeline.modifiers.has(me, id(EX_DMG)),
          },
          injectedBuffs: injected,
        }
      },

      // He gives his teammates nothing.
      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) party.gainEnergy(me, START_ENERGY)
        if (techniques) gainSquama(1)
      },
    }
  },
}
