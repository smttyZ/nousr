import { certain, FROZEN } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { ModifierSpec } from '../engine/modifiers'
import { EXTRA_ABILITY, type ExtraHit } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Misha (1312), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1312`) and ability script
 * (`ability-script.mjs 1312`). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1300/Misha.ts.
 * Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 100. Basic ATK: 100% (110%), +20 energy, +1 Skill Point. Skill: blast 200% / 80% (220% / 88%), +30 energy,
 *   -1 Skill Point, +1 hit on the next Ultimate. Ultimate: costs 100, then +5.
 * - Talent: every Skill Point an ally (Misha included) consumes: +1 hit on the next Ultimate and 2 (2.2) energy, raised by
 *   Energy Regeneration Rate ("regenerates"). His own Skill therefore adds 2 hits.
 * - Ultimate: 3 hits by default plus the stored ones, at most 10 in all, reset afterwards. Hit 1 is on the primary target, the
 *   rest each on a random enemy. 60% (64.8%) per hit, E4: +6 points. Just before each hit lands, a chance to Freeze for 1
 *   turn: debuffs always land, so every enemy hit is Frozen before the damage (B1's +80% on the first hit changes nothing).
 *   Toughness (script, `Arg01_StanceRatio`): 30 for hit 1, 15 for each other hit.
 * - Frozen: the enemy does not act, and at the start of its turn takes Ice Additional DMG of 30% (32.4%) of ATK.
 * - B2: Effect Hit Rate +60% during the Ultimate. B3: CRIT DMG +30% against Frozen enemies (Fribbels' `enemyFrozen`).
 * - E1: +1 hit per enemy on the field (at most 5) on the current Ultimate. E2: before each hit, DEF -16% for 3 turns (team, as
 *   Fribbels). E6: the Ultimate gives +30% DMG until the end of the turn (his own next turn end: script, OnPhase2), and the next
 *   Skill recovers 1 Skill Point after it.
 * - Technique: +2 hits on the next Ultimate.
 *
 * Random hits (K22): an enemy other than the primary target is hit at least once with q = 1 - (1 - 1/n)^(hits - 1). Its hits
 * are priced with the Freeze (and E2's DEF reduction) on, since each lands after it was applied; afterwards the debuffs are
 * there with chance q. A turn is skipped only for a certain Freeze (the primary target, or a lone enemy): see NOT MODELLED.
 * An enemy with Control RES (`profile.controlRes`) is never Frozen, as for Anaxa's Sublimation (K29).
 *
 * Where Fribbels differs: from E3 it has 65% per Ultimate hit; the text and tables say 64.8%, which the kit uses.
 *
 * IN-GAME CHECK: E2's DEF reduction counts down at the end of the enemy's turn. Read as yes.
 * IN-GAME CHECK: whether the Frozen DMG is dealt when the enemy was frozen during its own turn. Read as at its next turn start.
 *
 * NOT MODELLED:
 * - The skipped turn of a Freeze that is only likely (random hits on other enemies): the engine's Freeze is yes or no.
 *   The debuff and the Frozen DMG are weighted by q, but that enemy still acts.
 * - Freeze against an enemy with Control RES (game: the chance is lowered, not zero).
 * - The technique's overworld effect (enemies stop).
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT_FIRST = 30
const TOUGHNESS_ULT_BOUNCE = 15

const BASE_HITS = 3
const MAX_HITS = 10
const TECHNIQUE_HITS = 2
const E1_MAX_HITS = 5
const E2_TURNS = 3
const E4_PER_HIT = 0.06
const INTERLOCK_EHR = 0.6

/** Ids before `:<his key>`. */
export const E2_DEF_DOWN = 'misha.e2_def_down'
export const E6_DMG = 'misha.e6_dmg'

const FROZEN_HIT: ExtraHit = { id: 'misha.frozen', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

export function mishaScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skillMain: eidolon >= 5 ? 2.2 : 2.0,
    skillAdjacent: eidolon >= 5 ? 0.88 : 0.8,
    ultHit: eidolon >= 3 ? 0.648 : 0.6,
    frozen: eidolon >= 3 ? 0.324 : 0.3,
    talentEnergy: eidolon >= 5 ? 2.2 : 2,
  }
}

export const Misha: Kit = {
  characterId: '1312',
  path: 'Destruction',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = mishaScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '131201', 0),
      skillMain: base.skillMain * lv.ratio('skill', '131202', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '131202', 1),
      ultHit: base.ultHit * lv.ratio('ult', '131203', 1) + (e >= 4 ? E4_PER_HIT : 0),
      frozen: base.frozen * lv.ratio('ult', '131203', 3),
      talentEnergy: base.talentEnergy * lv.ratio('talent', '131204', 0),
    }
    const defDown = `${E2_DEF_DOWN}:${me}`
    const e6Dmg = `${E6_DMG}:${me}`

    /** Extra hits stored for the next Ultimate. */
    let stored = 0
    /** Hits of the Ultimate in progress. */
    let casting: number | undefined
    /** E6: the next Skill recovers a Skill Point. */
    let refund = false
    /** Enemies he has Frozen (or may have) that have not started a turn since. */
    const frozen = new Set<UnitId>()

    const addHits = (n: number) => {
      stored = Math.min(MAX_HITS - BASE_HITS, stored + n)
    }

    timeline.bus.on('skillPointsChanged', ({ amount }) => {
      if (amount >= 0 || battle.party.get(me).downed) return
      addHits(-amount)
      battle.party.gainEnergy(me, -amount * s.talentEnergy)
    })

    // Frozen: the Additional DMG at the start of the enemy's turn. FROZEN is still on (it ends at the turn's end).
    timeline.bus.on('turnStart', ({ unit }) => {
      if (!frozen.delete(unit) || battle.party.get(me).downed) return
      battle.attack({
        attacker: me,
        ability: EXTRA_ABILITY,
        parts: [{
          shape: 'single',
          target: unit,
          scaling: s.frozen,
          hit: battle.extraHitIndex(me, FROZEN_HIT.id, unit),
          additional: true,
          worldWeight: () => battle.presence(unit, FROZEN),
        }],
      })
    })

    const ultimate = () => {
      const enemies = battle.enemies.ids
      const target = battle.primary
      const hits = Math.min(MAX_HITS, BASE_HITS + stored + (e >= 1 ? Math.min(E1_MAX_HITS, enemies.length) : 0))
      stored = 0
      casting = hits
      if (e >= 6) {
        timeline.modifiers.apply({ id: e6Dmg, target: me, source: me, duration: { turns: 1, tick: 'turnEnd', countApplicationTurn: true } })
        refund = true
      }
      const bounces = hits - 1
      const landing = (enemy: UnitId) => (enemy === target ? 1 : 1 - (1 - 1 / enemies.length) ** bounces)
      const controllable = battle.enemies.profile.controlRes <= 0
      const specs = (enemy: UnitId): Omit<ModifierSpec, 'debuff'>[] => [
        ...(controllable ? [{ id: FROZEN, target: enemy, source: me, duration: { turns: 1, tick: 'turnEnd' as const } }] : []),
        ...(e >= 2 ? [{ id: defDown, target: enemy, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' as const } }] : []),
      ]
      // Every hit lands after its debuffs, so they are on while the attack is priced; then they get their real chance.
      const likely: { spec: Omit<ModifierSpec, 'debuff'>, before: ReturnType<typeof timeline.modifiers.get> }[] = []
      for (const enemy of enemies) {
        for (const spec of specs(enemy)) {
          if (certain(landing(enemy))) {
            battle.applyDebuff(spec)
          } else {
            likely.push({ spec, before: timeline.modifiers.get(enemy, spec.id) })
            timeline.modifiers.apply({ ...spec, debuff: true })
          }
        }
      }
      battle.attack({
        attacker: me,
        ability: 'ULT',
        parts: [
          { shape: 'single', target, scaling: s.ultHit, hit: 0, toughness: TOUGHNESS_ULT_FIRST },
          { shape: 'bounce', scaling: s.ultHit, hits: bounces, hit: 0, toughness: TOUGHNESS_ULT_BOUNCE },
        ],
      })
      for (const { spec, before } of likely) {
        // A Weakness Break during the attack froze it for certain: that stays.
        if (spec.id === FROZEN && battle.enemies.isFrozen(spec.target)) continue
        timeline.modifiers.remove(spec.target, spec.id)
        if (before) {
          const { id, target: on, source, debuff, chance, turnsLeft, duration } = before
          timeline.modifiers.apply({ id, target: on, source, debuff, chance, ...(duration && { duration: { ...duration, turns: turnsLeft! } }) })
        }
        battle.applyDebuff({ ...spec, chance: landing(spec.target) })
      }
      if (controllable) {
        for (const enemy of enemies) {
          frozen.add(enemy)
          if (certain(landing(enemy))) battle.enemies.freeze(enemy)
        }
      }
      casting = undefined
    }

    const enemyState = (enemy: UnitId) => ({ e2DefReduction: certain(battle.presence(enemy, defDown)) })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              addHits(1)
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
              if (refund) {
                refund = false
                battle.gainSkillPoints(1)
              }
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              battle.party.gainEnergy(me, ULT_ENERGY)
              ultimate()
            }),
        },
      },

      quantities: {
        /** Hits the next Ultimate has, before E1. */
        ult_hits: () => BASE_HITS + stored,
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          ...enemyState(enemy),
          ultHitsOnTarget: casting ?? BASE_HITS + stored,
          enemyFrozen: lv.major(3) && certain(battle.presence(enemy, FROZEN)),
          e6UltDmgBoost: timeline.modifiers.has(me, e6Dmg),
        },
        extraHits: [FROZEN_HIT],
        injectedBuffs: casting !== undefined && lv.major(2)
          ? [{ stat: 'EFFECT_HIT_RATE', value: INTERLOCK_EHR, target: 'self' }]
          : [],
      }),

      teammateState: (_attacker, enemy) => ({ characterConditionals: enemyState(enemy) }),

      onBattleStart: ({ techniques }) => {
        if (techniques) addHits(TECHNIQUE_HITS)
      },
    }
  },
}
