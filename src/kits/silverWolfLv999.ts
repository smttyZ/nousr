import type { Battle, HitPart, Member } from '../battle/battle'
import type { ElationSkillUse } from '../battle/elation'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Silver Wolf LV.999 (1506, Elation, Imaginary), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1506`), the
 * ability script (`ability-script.mjs 1506`) and Fribbels' `conditionals/character/1500/SilverWolfLv999.ts`.
 *
 * FLOW CHART (MMR = "Hidden MMR", her special energy; SP = team Skill Points; CB = her Certified Banger)
 *
 *   MMR: 0 at the start. Cap 60 + 240 = 300; 360 while the path is ascended (999 at ascension level 2); cut back when it ends.
 *     +N      for every N Punchline the team gains, from anyone (start of battle and after every Aha Instant included)
 *     +15     normal Elation Skill; +20 more at 20+ Punchline taken into account, +20 more at 40+ (B2, both Elation Skills)
 *     +20     entering Godmode (B3)
 *     +20%    of the Certified Banger she gains while ascended (Innate Trace)
 *     -60     Ultimate (cost)
 *     -all    leaving Godmode (E1: keeps 20%)
 *   MMR -> CRIT Rate 0.44% each (E5; 0.4% below), past 100% CRIT DMG 0.88% each (Fribbels `hiddenMmr`)
 *
 *   NORMAL
 *     Basic:  +1 SP, 100% ATK (E3 110%); CB held: + 40% Elation DMG (E5 44%) on the target
 *     Skill:  -1 SP, +5 Punchline, then 160% ATK (E3 176%) to all; CB held: + 40% (44%) Elation DMG on all
 *     Elation Skill "Pro-Gamer Move": +15 MMR (+B2), no damage
 *     Ultimate (MMR >= 60) --> GODMODE: -60 MMR, +B3, E2: her timed buffs +1 turn, loot chance back to 100%,
 *                             3 Enhanced Basic uses, action advanced 100%
 *
 *   GODMODE  (no Ultimate, no Skill: the game forces the Enhanced Basic)
 *     Zone (E1: enemies take +20%): each SP an ally consumes while she holds CB may set off a Top Loot Box:
 *         chance 100% x 20%^(boxes set off since the last reset); resets on entering and on the Enhanced Elation Skill
 *     Enhanced Basic (-1 use): 33 bounces, box, 33 bounces, box, 34 bounces, box, final hit. 264% over the 100 bounces + 110%
 *         split over the enemies (E3 values). CB held: Elation DMG; no CB: ATK DMG. All of it, boxes included, x(1 + 15% per 60
 *         MMR, at most 2 steps). E6: merrymake +50%.
 *     Elation Skill "Honkai-DMG Demo": 6 bounces of 99% Elation DMG (E3 94.5%, base 90%), +B2, loot chance back to 100%
 *     E2: every 120 MMR (the MMR held on entering counts) -> 1 extra turn and +1 use
 *     uses reach 0 --> NORMAL (after that action), MMR cleared (E1: 20% kept)
 *
 *   Top Loot Box: 90% Elation DMG (E5 99%) split over all enemies, toughness 30 each, then one random effect
 *     Big Flipping Sword:  True DMG 20% of the box's DMG on the highest-HP enemy
 *     Kaboom Eggsplosion:  +2 SP
 *     Funky Munch Bean:    +3 Punchline (before the damage)
 *   Which one is a weighted draw (script, `RollItemIndex`). Weights start at 1. Before a draw: Kaboom x10 at SP <= 1, else x0.001
 *   at the SP limit, else x0.1 at SP >= 4; Funky x10 at MMR < 60, else x0.001 at the MMR cap, else x0.1 at MMR >= 120.
 *   After it: the drawn one keeps its weight x0.01, the others go back to 1.
 *
 * EXPECTED VALUES (no randomness): the loot chance is kept as the exact distribution of "boxes set off since the reset"; a box
 * that may trigger with chance q deals q of its damage and toughness and gives q of each effect. The draw's memory is the exact
 * distribution of weights, moved only by the share q. SP, Punchline and MMR therefore become fractions, and the draw's and the
 * multiplier's thresholds are read on those expected numbers.
 *
 * The script's readings used here (text silent or unclear): the box is a `trigger`, not an attack; the Ultimate takes 60 MMR and
 * keeps the rest (`Skill03_Phase02` puts the overflow back); the 40% Basic hit does not ride on the Enhanced Basic (`Skill11` has no
 * such hit, Fribbels adds one: not used); the 15% per 60 MMR and the E6 merrymake cover the Enhanced Basic's boxes too
 * (`_M_..._IsDuringSkill11`; Fribbels gives E6 merrymake to Basic ATK hits only, so it is injected instead).
 *
 * No Elation Skill outside an Aha Instant: neither her text, her script, her eidolons nor her light cone has her use one, so the kit
 * never calls `useElationSkill`.
 *
 * IN-GAME CHECK (see the report / docs/in-game-checks.md): her Participant ID; whether she starts a battle with 0 MMR; whether
 * the Ultimate really leaves the MMR above 60; whether the True DMG is multiplied a second time by the 15% per 60 MMR (read as no).
 *
 * NOT MODELLED:
 * - E6: the All-Type Weakness for teammates (no per-enemy weaknesses in the engine). Her own hits remove toughness anyway.
 * - The kill-all interruption of the Enhanced Basic and its buff extension (enemies never die, S6).
 * - E2's extension of buffs that are not timeline modifiers on her own clock (counters kept inside another kit or item).
 * - The technique's Top Loot Box damage (technique damage stays out); its 3 Punchline are given.
 * - Crowd control immunity (allies are never controlled).
 */

/**
 * Participant ID. GUESS: neither the text nor the game data holds it. It only orders her among Elation characters.
 * IN-GAME CHECK.
 */
export const PARTICIPANT_ID = 999

export const ULT_COST = 60
export const MMR_CAP = 300
export const MMR_CAP_ASCENDED: Record<1 | 2, number> = { 1: 360, 2: 999 }
const ASCENDED_MMR_SHARE = 0.2
const ELATION_SKILL_MMR = 15
const B2_STEP = 20
const B2_THRESHOLDS = [20, 40] as const
const B3_MMR = 20
export const GODMODE_USES = 3
const E1_KEEP = 0.2
export const E2_STEP = 120
const SKILL_PUNCHLINE = 5
const TECHNIQUE_PUNCHLINE = 3

const CHANCE_DECAY = 0.2
const BOX_SP = 2
const BOX_PUNCHLINE = 3
const SWORD_SHARE = 0.2
const REPEAT_WEIGHT = 0.01

const BOUNCES = [33, 33, 34] as const
const MMR_STEP = 60
const MMR_STEP_BONUS = 0.15
const MMR_MAX_STEPS = 2
const E6_MERRYMAKE = 0.5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_BOUNCES = 30
const TOUGHNESS_FINAL = 30
const TOUGHNESS_BOX = 30
const TOUGHNESS_DEMO = 30
const DEMO_HITS = 6

const EPSILON = 1e-9
/** A draw memory less likely than this is dropped. */
const PRUNE = 1e-10

/** Multiples at the maximum level for this eidolon. */
export function silverWolfLv999Scalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    bounces: eidolon >= 3 ? 2.64 : 2.4,
    final: eidolon >= 3 ? 1.1 : 1,
    skill: eidolon >= 3 ? 1.76 : 1.6,
    box: eidolon >= 5 ? 0.99 : 0.9,
    talent: eidolon >= 5 ? 0.44 : 0.4,
    demo: eidolon >= 5 ? 0.99 : eidolon >= 3 ? 0.945 : 0.9,
  }
}

/** The draw's memory: the weights of [Sword, Kaboom, Funky] as the next draw finds them, with its probability. */
export interface DrawState {
  weights: [number, number, number]
  p: number
}

/**
 * One draw of the Top Loot Box's effect, happening with probability `q`. Returns the chance of each effect given that it happens,
 * and the memory afterwards.
 */
export function drawLootBox(
  memory: readonly DrawState[],
  now: { sp: number, maxSp: number, mmr: number, maxMmr: number },
  q = 1,
): { chances: [number, number, number], memory: DrawState[] } {
  const kaboom = now.sp <= 1 + EPSILON ? 10 : now.sp >= now.maxSp - EPSILON ? 0.001 : now.sp >= 4 - EPSILON ? 0.1 : 1
  const funky = now.mmr < MMR_STEP - EPSILON ? 10 : now.mmr >= now.maxMmr - EPSILON ? 0.001 : now.mmr >= 2 * MMR_STEP - EPSILON ? 0.1 : 1
  const chances: [number, number, number] = [0, 0, 0]
  const next = new Map<string, DrawState>()
  const keep = (weights: [number, number, number], p: number) => {
    if (!(p > PRUNE)) return
    const key = weights.map((w) => w.toPrecision(10)).join(',')
    const old = next.get(key)
    if (old) old.p += p
    else next.set(key, { weights, p })
  }
  for (const state of memory) {
    const weights: [number, number, number] = [state.weights[0], state.weights[1] * kaboom, state.weights[2] * funky]
    const total = weights[0] + weights[1] + weights[2]
    weights.forEach((w, i) => {
      const chance = w / total
      chances[i] = chances[i]! + state.p * chance
      const after: [number, number, number] = [1, 1, 1]
      after[i] = w * REPEAT_WEIGHT
      keep(after, state.p * chance * q)
    })
    keep(state.weights, state.p * (1 - q))
  }
  const sum = [...next.values()].reduce((a, s) => a + s.p, 0)
  return { chances, memory: [...next.values()].map((s) => ({ weights: s.weights, p: s.p / sum })) }
}

export const SilverWolfLv999: Kit = {
  characterId: '1506',
  path: 'Elation',
  element: 'Imaginary',
  maxEnergy: 0,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, elation } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = silverWolfLv999Scalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '150601', 0),
      bounces: max.bounces * lv.ratio('basic', '150608', 0),
      final: max.final * lv.ratio('basic', '150608', 3),
      skill: max.skill * lv.ratio('skill', '150602', 0),
      box: max.box * lv.ratio('ult', '150603', 2),
      talent: max.talent * lv.ratio('talent', '150604', 2),
      demo: max.demo * lv.ratio('elation', '150621', 0),
    }
    /** Fribbels turns MMR into CRIT at the eidolon's maximum talent level; a lower level counts each point for less. */
    const mmrRate = lv.ratio('talent', '150604', 3)

    let mmr = 0
    let godmode = false
    let uses = 0
    /** MMR gained in this Godmode that E2 has not yet turned into an extra turn. */
    let e2Count = 0
    /** `boxes[k]`: the chance that k boxes have been set off since the loot chance was last reset. */
    let boxes = [1]
    let memory: DrawState[] = [{ weights: [1, 1, 1], p: 1 }]
    const queued: number[] = []
    let resolving = false
    /** Set while the Enhanced Basic ATK is under way. */
    let enhanced = false
    /** Set while an Enhanced Basic ATK part without Certified Banger is priced: ATK DMG, Fribbels' plain Basic hit. */
    let atkPricing = false
    /** DMG of the Top Loot Box being dealt, for the Sword. */
    let boxTally: number | undefined

    const downed = () => battle.party.get(me).downed
    const banger = () => elation.certifiedBanger(me)
    const cap = () => (elation.ascension ? MMR_CAP_ASCENDED[elation.ascension.level] : MMR_CAP)

    const extraTurns = () => {
      while (e2Count >= E2_STEP - EPSILON) {
        e2Count -= E2_STEP
        uses += 1
        battle.grantExtraTurn(me)
      }
    }

    const gainMmr = (amount: number) => {
      if (!(amount > 0) || downed()) return
      const before = mmr
      mmr = Math.min(cap(), mmr + amount)
      if (godmode && e >= 2 && mmr > before) {
        e2Count += mmr - before
        extraTurns()
      }
    }

    const mmrMultiplier = () => (enhanced ? 1 + MMR_STEP_BONUS * Math.min(MMR_MAX_STEPS, Math.floor(mmr / MMR_STEP + EPSILON)) : 1)

    const weakness = e >= 6 ? { ignoresWeakness: true } : {}

    /** One Top Loot Box that happens with probability `q`: inside an action of hers. */
    const lootBox = (q: number) => {
      const drawn = drawLootBox(memory, { sp: battle.skillPoints, maxSp: battle.maxSkillPoints, mmr, maxMmr: cap() }, q)
      memory = drawn.memory
      const [sword, kaboom, funky] = drawn.chances
      const room = Math.max(0, battle.maxSkillPoints - battle.skillPoints)
      battle.gainSkillPoints(q * kaboom * Math.min(BOX_SP, room), me)
      elation.gainPunchline(q * funky * BOX_PUNCHLINE, me)
      const enemies = battle.enemies.ids.length
      boxTally = 0
      let dealt = 0
      try {
        battle.attack({
          attacker: me,
          ability: 'UNIQUE',
          parts: [{ shape: 'aoe', scaling: (s.box * q * mmrMultiplier()) / enemies, hit: 0, toughness: TOUGHNESS_BOX * q, ...weakness }],
        })
        dealt = boxTally
      } finally {
        boxTally = undefined
      }
      const target = battle.highestHpAmong(battle.enemies.ids, { attacker: me, ability: 'UNIQUE', hit: 0 })
      battle.dealFlatDamage({ attacker: me, enemy: target, amount: sword * SWORD_SHARE * dealt, kind: 'TRUE', label: 'big_flipping_sword' })
    }

    timeline.bus.on('damageDealt', (hit) => {
      if (boxTally !== undefined && hit.attacker === me && hit.ability === 'UNIQUE') boxTally += hit.damage
    })

    // The Zone: each SP an ally consumes may set off a box, which comes after that action.
    timeline.bus.on('skillPointsChanged', (event) => {
      if (!godmode || downed() || !(event.amount < 0) || event.by === undefined || !battle.isAlly(event.by) || !(banger() > 0)) return
      let left = -event.amount
      while (left > EPSILON) {
        const share = Math.min(1, left)
        left -= share
        const next = new Array<number>(boxes.length + 1).fill(0)
        let q = 0
        boxes.forEach((p, k) => {
          const hit = p * CHANCE_DECAY ** k * share
          q += hit
          next[k]! += p - hit
          next[k + 1]! += hit
        })
        boxes = next.filter((p, k) => k < 1 || p > PRUNE)
        queued.push(q)
      }
    })

    const resolveBoxes = () => {
      if (resolving) return
      resolving = true
      try {
        while (queued.length > 0) {
          const q = queued.shift()!
          if (!godmode || downed()) continue
          battle.performAction(me, 'top_loot_box', 'trigger', () => lootBox(q))
        }
      } finally {
        resolving = false
      }
    }

    const leaveGodmode = () => {
      godmode = false
      uses = 0
      e2Count = 0
      queued.length = 0
      mmr = e >= 1 ? mmr * E1_KEEP : 0
    }

    timeline.bus.on('actionUsed', (action) => {
      resolveBoxes()
      // The exit is an inserted ability after the action that used the last Enhanced Basic ATK.
      if (godmode && action.actor === me && action.kind === 'basic' && uses <= 0) leaveGodmode()
    })

    timeline.bus.on('punchlineChanged', (event) => gainMmr(event.after - event.before))
    timeline.bus.on('certifiedBangerGained', (event) => {
      if (event.unit === me && elation.ascension) gainMmr(event.points * ASCENDED_MMR_SHARE)
    })
    timeline.bus.on('ascensionChanged', () => {
      mmr = Math.min(mmr, cap())
    })
    timeline.bus.on('unitDowned', (event) => {
      if (event.unit !== me) return
      if (godmode) leaveGodmode()
    })

    /** E2: every timed buff on her own clock lasts 1 turn longer. */
    const extendBuffs = () => {
      for (const modifier of timeline.modifiers.on(me)) {
        if (!modifier.debuff && modifier.duration?.clock === me && modifier.turnsLeft !== undefined) modifier.turnsLeft += 1
      }
    }

    const bonusMmr = (punchline: number) => (lv.major(2) ? B2_THRESHOLDS.filter((t) => punchline >= t - EPSILON).length * B2_STEP : 0)

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new Error(`${me}: "${target}" is not an enemy, and her Basic ATK targets an enemy`)
      return target
    }

    /** One part of the Enhanced Basic ATK: Elation DMG with Certified Banger, ATK DMG without. */
    const enhancedPart = (part: HitPart) => {
      atkPricing = !(banger() > 0)
      try {
        battle.attack({ attacker: me, ability: 'BASIC', parts: [part] })
      } finally {
        atkPricing = false
      }
    }

    const enhancedBasic = () => {
      battle.performAction(me, 'enhanced_basic', 'basic', () => {
        enhanced = true
        try {
          for (const hits of BOUNCES) {
            enhancedPart({ shape: 'bounce', scaling: (s.bounces / 100) * mmrMultiplier(), hits, hit: 0, toughness: TOUGHNESS_BOUNCES / 100, ...weakness })
            lootBox(1)
          }
          enhancedPart({ shape: 'aoe', scaling: (s.final * mmrMultiplier()) / battle.enemies.ids.length, hit: 0, toughness: TOUGHNESS_FINAL, ...weakness })
          uses -= 1
        } finally {
          enhanced = false
        }
      })
    }

    const normalBasic = (target: UnitId) => {
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        const parts: HitPart[] = [{ shape: 'single', target, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, ...weakness }]
        if (banger() > 0) parts.push({ shape: 'single', target, scaling: s.talent, hit: 1 })
        battle.attack({ attacker: me, ability: 'BASIC', parts })
      })
    }

    const elationSkill = (use: ElationSkillUse) => {
      battle.performAction(me, 'elation_skill', 'elationSkill', () => {
        if (!godmode) {
          gainMmr(ELATION_SKILL_MMR + bonusMmr(use.punchline))
          return
        }
        battle.attack({
          attacker: me,
          ability: 'ELATION_SKILL',
          parts: [{ shape: 'bounce', scaling: s.demo, hits: DEMO_HITS, hit: 0, toughness: TOUGHNESS_DEMO, ...weakness }],
        })
        gainMmr(bonusMmr(use.punchline))
        boxes = [1]
      })
    }

    const zoneBuffs = () => ({ e1Vulnerability: godmode && !downed(), e6ResPen: !downed() })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: (target) => (godmode ? enhancedBasic() : normalBasic(enemyTarget(target))),
        },
        skill: {
          kind: 'skill',
          canUse: () => !godmode && battle.skillPoints >= 1,
          use: () => {
            if (godmode) throw new Error(`${me}: no Skill in the Godmode Player state`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              elation.gainPunchline(SKILL_PUNCHLINE, me)
              const parts: HitPart[] = [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL, ...weakness }]
              if (banger() > 0) parts.push({ shape: 'aoe', scaling: s.talent, hit: 1 })
              battle.attack({ attacker: me, ability: 'SKILL', parts })
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !godmode && mmr >= ULT_COST - EPSILON,
          use: () => {
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              mmr = Math.max(0, mmr - ULT_COST)
              if (e >= 2) extendBuffs()
              if (lv.major(3)) gainMmr(B3_MMR)
              godmode = true
              uses = GODMODE_USES
              boxes = [1]
              // E2 counts "including the initial Hidden MMR".
              e2Count = e >= 2 ? mmr : 0
              extraTurns()
              timeline.advance(me, 1)
            })
          },
        },
      },

      quantities: {
        hidden_mmr: () => mmr,
        godmode: () => godmode,
        enhanced_basics_left: () => uses,
        certified_banger: banger,
      },

      elationSkill: { order: PARTICIPANT_ID, use: elationSkill },

      attackerState: () => {
        const cb = banger()
        const injected: InjectedBuff[] =
          e >= 6 && enhanced ? [{ stat: 'MERRYMAKE', value: E6_MERRYMAKE, target: 'self', label: 'Solo Maxxing! merrymake' }] : []
        return {
          characterConditionals: {
            godmodePlayer: godmode && !atkPricing,
            certifiedBanger: cb > 0,
            certifiedBangerStacks: cb,
            punchlineStacks: elation.accounted ?? 0,
            hiddenMmr: mmr * mmrRate,
            spdToElation: lv.major(1),
            // Injected above instead: Fribbels would give it to every Basic ATK and to nothing else.
            e6Merrymake: false,
            ...zoneBuffs(),
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: () => ({ characterConditionals: zoneBuffs() }),

      onBattleStart: ({ techniques }) => {
        if (techniques) elation.gainPunchline(TECHNIQUE_PUNCHLINE, me)
      },
    }
  },
}
