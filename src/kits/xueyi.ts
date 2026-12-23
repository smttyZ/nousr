import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Xueyi (1214, Destruction, Quantum), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1214`), the ability script
 * (`ability-script.mjs 1214`, `--json` for the file) and Fribbels' `conditionals/character/1200/Xueyi.ts`.
 * Values are Basic Lv6 / others Lv10 (E3: Skill 12, Basic 7; E5: Ultimate 12, Talent 12).
 *
 * - Energy 120. Basic ATK: 100% (110%), +20, +1 SP, toughness 30. Skill: blast 140% / 70% (154% / 77%), +30, -1 SP, toughness 60 / 30.
 * - Ultimate (costs 120, +5): 250% (270%) to one enemy, toughness 120 whatever the weakness; a break it causes is Quantum.
 *   DMG up by 15% (16.2%) per 30 toughness it takes, at most 60% (64.8%). The script: up to 30 counts as one, above that it is
 *   divided by 30 and not rounded.
 * - Talent: toughness she takes gives Karma; teammates' attacks that take toughness give 1 per attack. At 8 (E6: 6) Karma she
 *   consumes it all for a Follow-Up ATK: 3 hits of 90% (99%), each on a random enemy, toughness 15 a hit. Its own toughness gives none.
 * - Trace 1: DMG up by her Break Effect, at most +240% (Fribbels). Trace 2: +10% on the Ultimate against a target with at least half
 *   its toughness, judged before the hit (Fribbels' switch, set live). Trace 3: Karma over the cap is tallied (at most 6) and given
 *   back after the Follow-Up.
 * - E1: +40% Follow-Up DMG (Fribbels). E2: the Follow-Up ignores Weakness Types and restores 5% of her Max HP. E4: the Ultimate
 *   gives +40% Break Effect for 2 turns, from before its own hit (script). E6: cap 6.
 *
 * Readings
 * - Karma counts the toughness really taken (Weakness Break Efficiency included, never more than was left, none from a broken or
 *   non-weak enemy). Own attacks: 1 for up to 30, otherwise toughness / 30 rounded down, over the whole attack (Basic 1, Skill
 *   2 + 1 per neighbour, Ultimate 4). A teammate, its summon or memosprite: 1 per action, whatever the amount.
 * - Toughness taken is seen as the change in the enemies' bars at each resolved attack.
 * - A full Karma launches the Follow-Up after the action that filled it.
 * - The Follow-Up gives 2 energy per hit (6), like each hit's SP base in the script.
 * - The Ultimate's bonus is from the toughness this hit can take (broken or nearly broken: less, or nothing).
 *
 * IN-GAME CHECK: whether Karma and the Ultimate's bonus count only toughness really taken (built), or the attack's full value
 * also on a broken or nearly broken enemy.
 * IN-GAME CHECK: how a toughness amount that is not a multiple of 30 rounds into Karma (built: down, but at least 1).
 * IN-GAME CHECK: whether the Follow-Up's energy is 2 per hit (built) or 2 in all.
 *
 * NOT MODELLED
 * - The Technique (its attack, toughness, and the Karma that toughness would give), as for the other kits (decision of 2026-11-12).
 * - Outgoing Healing Boost on the E2 heal.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_HIT_ENERGY = 2
const FUA_HITS = 3

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 120
const TOUGHNESS_FUA_HIT = 15
/** The toughness one Karma stack, and one step of the Ultimate's bonus, stands for. */
const TOUGHNESS_UNIT = 30

const KARMA_MAX = 8
const E6_KARMA_MAX = 6
const TALLY_MAX = 6
const TRACE2_RATIO = 0.5
const E2_HEAL = 0.05
const E4_TURNS = 2
const EPSILON = 1e-9

export const E4_BUFF = 'xueyi.e4'

/** Multiples at the maximum level for this eidolon. */
export function xueyiScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    skillMain: eidolon >= 3 ? 1.54 : 1.4,
    skillAdjacent: eidolon >= 3 ? 0.77 : 0.7,
    ult: eidolon >= 5 ? 2.7 : 2.5,
    ultPerUnit: eidolon >= 5 ? 0.162 : 0.15,
    ultMax: eidolon >= 5 ? 0.648 : 0.6,
    fua: eidolon >= 5 ? 0.99 : 0.9,
  }
}

/** Karma for this much of her own toughness reduction. */
export function karmaFor(toughness: number): number {
  if (!(toughness > EPSILON)) return 0
  return Math.max(1, Math.floor(toughness / TOUGHNESS_UNIT + EPSILON))
}

/** The Ultimate's bonus for the toughness the hit takes (the script's steps: at most 30 is one, above that no rounding). */
export function ultBonus(toughness: number, perUnit: number, max: number): number {
  if (!(toughness > EPSILON)) return 0
  return Math.min(max, Math.max(1, toughness / TOUGHNESS_UNIT) * perUnit)
}

export const Xueyi: Kit = {
  characterId: '1214',
  path: 'Destruction',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = xueyiScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '121401', 0),
      skillMain: max.skillMain * lv.ratio('skill', '121402', 0),
      skillAdjacent: max.skillAdjacent * lv.ratio('skill', '121402', 1),
      ult: max.ult * lv.ratio('ult', '121403', 0),
      ultPerUnit: max.ultPerUnit * lv.ratio('ult', '121403', 1),
      ultMax: max.ultMax * lv.ratio('ult', '121403', 2),
      fua: max.fua * lv.ratio('talent', '121404', 1),
    }
    const karmaMax = e >= 6 ? E6_KARMA_MAX : KARMA_MAX
    const e4Buff = `${E4_BUFF}:${me}`

    let karma = 0
    let tally = 0
    let ultBoost = 0
    let firing = false

    const gainKarma = (amount: number) => {
      const total = karma + amount
      if (total > karmaMax && lv.major(3)) tally = Math.min(TALLY_MAX, tally + total - karmaMax)
      karma = Math.min(karmaMax, total)
    }

    // ---- toughness taken, seen as the change of the bars

    const seen = new Map<UnitId, number>(enemies.ids.map((id) => [id, enemies.toughness(id)]))
    const takenSince = (): number => {
      let taken = 0
      for (const id of enemies.ids) {
        const left = enemies.toughness(id)
        taken += Math.max(0, seen.get(id)! - left)
        seen.set(id, left)
      }
      return taken
    }
    timeline.bus.on('toughnessRecovered', ({ enemy }) => seen.set(enemy, enemies.toughness(enemy)))

    /** One per action in progress: what its attacks took. */
    interface Frame { followUp: boolean, own: number, teammate: boolean }
    const frames: Frame[] = []
    timeline.bus.on('actionStarted', ({ actor, action }) => {
      frames.push({ followUp: actor === me && action === 'follow_up', own: 0, teammate: false })
    }, { priority: 1000 })

    timeline.bus.on('attackResolved', ({ attacker }) => {
      const taken = takenSince()
      if (!(taken > EPSILON) || party.get(me).downed) return
      const frame = frames[frames.length - 1]
      if (attacker !== me) {
        if (frame) frame.teammate = true
        else gainKarma(1)
      } else if (!frame) gainKarma(karmaFor(taken))
      else if (!frame.followUp) frame.own += taken
    })

    timeline.bus.on('actionUsed', () => {
      const frame = frames.pop()
      if (!frame || party.get(me).downed) return
      if (frame.own > 0) gainKarma(karmaFor(frame.own))
      if (frame.teammate) gainKarma(1)
    }, { priority: 1000 })

    // ---- the Follow-Up ATK

    const canAct = () => timeline.has(me) && !party.get(me).downed && !party.isDeparted(me)

    const followUp = () => {
      battle.performAction(me, 'follow_up', 'followUp', () => {
        karma = 0
        if (e >= 2) party.heal(me, E2_HEAL * party.get(me).maxHp, me)
        party.gainEnergy(me, FUA_HITS * FUA_HIT_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{ shape: 'bounce', scaling: s.fua, hits: FUA_HITS, hit: 0, toughness: TOUGHNESS_FUA_HIT, ignoresWeakness: e >= 2 }],
        })
        if (lv.major(3)) {
          karma = Math.min(karmaMax, karma + tally)
          tally = 0
        }
      })
    }

    const fire = () => {
      if (firing) return
      firing = true
      try {
        while (karma >= karmaMax && canAct()) followUp()
      } finally {
        firing = false
      }
    }
    timeline.bus.on('actionUsed', fire, { priority: -50 })
    timeline.bus.on('turnStart', fire)

    // ---- actions

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: [0.4, 0.6] }],
        })
      })

    const skill = () =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{
            shape: 'blast',
            scaling: s.skillMain,
            adjacent: s.skillAdjacent,
            hit: 0,
            toughness: TOUGHNESS_SKILL,
            adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
          }],
        })
      })

    const canUltimate = () => !party.get(me).downed && party.get(me).energy >= MAX_ENERGY - EPSILON

    const ultimate = () =>
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, 0)
        party.gainEnergy(me, ULT_ENERGY)
        if (e >= 4) timeline.modifiers.apply({ id: e4Buff, target: me, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
        const target = battle.primary
        const efficiency = battle.combatStats(me).breakEfficiency ?? 0
        ultBoost = ultBonus(Math.min(TOUGHNESS_ULT * (1 + efficiency), enemies.toughness(target)), s.ultPerUnit, s.ultMax)
        try {
          battle.attack({
            attacker: me,
            ability: 'ULT',
            parts: [{ shape: 'single', target, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT, ignoresWeakness: true }],
          })
        } finally {
          ultBoost = 0
        }
      })

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: { kind: 'skill', canUse: () => battle.skillPoints >= 1, use: skill },
        ultimate: {
          kind: 'ultimate',
          canUse: canUltimate,
          use: () => {
            if (!canUltimate()) throw new Error(`${me}: the Ultimate needs ${MAX_ENERGY} energy`)
            ultimate()
          },
        },
      },

      quantities: {
        karma: () => karma,
        karma_tally: () => tally,
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          beToDmgBoost: lv.major(1),
          enemyToughness50: lv.major(2) && enemies.toughness(enemy) >= enemies.maxToughness(enemy) * TRACE2_RATIO - EPSILON,
          toughnessReductionDmgBoost: ultBoost,
          fuaHits: FUA_HITS,
          e4BeBuff: e >= 4 && timeline.modifiers.has(me, e4Buff),
        },
      }),

      teammateState: () => ({}),
    }
  },
}
