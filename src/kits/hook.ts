import { certain } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { UnitId } from '../engine/events'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Hook (1109, Destruction, Fire), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1109`), the ability script
 * (`ability-script.mjs 1109`, `--json` for the file) and Fribbels' `conditionals/character/1100/Hook.ts`.
 * Values are Basic Lv6 / others Lv10 (E3: Skill 12, Basic 7; E5: Ultimate 12, Talent 12).
 *
 * - Energy 120. Basic ATK: 100% (110%), +20, +1 SP, toughness 30.
 * - Skill: 240% (264%), +30, -1 SP, toughness 60, then Burn for 2 turns. Burn: 65% (71.5%) of ATK at the enemy's turn start.
 * - Enhanced Skill (the Skill after an Ultimate): 280% (308%) to the target and 80% (88%) to its neighbours, toughness 60 / 30,
 *   Burn on the target only.
 * - Ultimate (costs 120, +5): 400% (432%), toughness 90 in two hits (0.3 / 0.7, script). Then the next Skill is enhanced.
 * - Talent: per Burned enemy attacked, 100% (110%) Fire Additional DMG and 5 energy. Judged BEFORE the attack's own Burn (script:
 *   the talent check comes before the Burn is added). Any Burn counts, anyone's.
 * - Trace 1: 5% of Max HP restored per Talent trigger. Trace 2 (crowd control resist): nothing to model. Trace 3: after the
 *   Ultimate, 5 more energy and her action advanced 20% (nothing to advance when the Ultimate is used on her turn before she acts).
 * - E1: Enhanced Skill +20% DMG (Fribbels). E2: the Skill's Burn lasts 1 turn longer. E4: a Talent trigger Burns the neighbours of the
 *   attack's target as the Skill does (turns and DoT; script: the E4 Burn adds the E2 turn too, so it lasts 3). E6: +20% DMG against Burned enemies (Fribbels).
 * - Technique: Burn on every enemy for 3 turns at 50% ATK; a Skill Burn replaces it (one modifier in the script). E2 does not
 *   extend it. Its hit is left out.
 *
 * The Talent's damage is the kernel's own second hit of BASIC / SKILL / ULT (`targetBurned`). Fribbels prices the DoT with a 100%
 * base chance, so its damage is cut by the enemy's Effect RES as for Serval.
 *
 * IN-GAME CHECK: whether the Ultimate used on her own turn, before she acts, wastes Trace 3's advance (built: wasted, as for
 *   Aglaea's self-advance). After her action it shortens her next turn, as the engine does for any advance then.
 *
 * NOT MODELLED
 * - The Technique's hit (and the Talent on it).
 * - Outgoing Healing Boost on the Trace 1 heal.
 * - Burn from a Weakness Break (K7b).
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TALENT_ENERGY = 5
const TRACE_ENERGY = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 90

const BURN_TURNS = 2
const E2_TURNS = 1
const TECHNIQUE_TURNS = 3
const TECHNIQUE_DOT = 0.5
const TRACE_HEAL = 0.05
const TRACE_ADVANCE = 0.2
const EPSILON = 1e-9

/** The Burn's debuff id, before `:<her key>`. */
export const BURN = 'hook.burn'

export function hookScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    skill: eidolon >= 3 ? 2.64 : 2.4,
    dot: eidolon >= 3 ? 0.715 : 0.65,
    enhancedMain: eidolon >= 3 ? 3.08 : 2.8,
    enhancedAdjacent: eidolon >= 3 ? 0.88 : 0.8,
    ult: eidolon >= 5 ? 4.32 : 4,
    talent: eidolon >= 5 ? 1.1 : 1,
  }
}

export const Hook: Kit = {
  characterId: '1109',
  path: 'Destruction',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = hookScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '110901', 0),
      skill: max.skill * lv.ratio('skill', '110902', 0),
      dot: max.dot * lv.ratio('skill', '110902', 3),
      enhancedMain: max.enhancedMain * lv.ratio('skill', '110909', 0),
      enhancedAdjacent: max.enhancedAdjacent * lv.ratio('skill', '110909', 4),
      ult: max.ult * lv.ratio('ult', '110903', 0),
      talent: max.talent * lv.ratio('talent', '110904', 0),
    }
    const burn = `${BURN}:${me}`
    const skillBurnTurns = BURN_TURNS + (e >= 2 ? E2_TURNS : 0)

    let enhanced = false
    /** True while the Enhanced Skill is being priced (Fribbels' `enhancedSkill`, which carries E1). */
    let pricingEnhanced = false
    let actedThisTurn = false
    /** Per enemy, the DoT multiple of her Burn on it (the technique's is its own). */
    const dotScaling = new Map<UnitId, number>()

    battle.dots.define(burn, { types: ['burn'], deal: kernelDot(battle, me, burn, (enemy) => dotScaling.get(enemy) ?? s.dot) })

    const burned = (enemy: UnitId) => battle.dots.chance(enemy, 'burn')

    const applyBurn = (enemy: UnitId, turns: number, scaling: number, chance = 1) => {
      dotScaling.set(enemy, scaling)
      battle.applyDebuff({ id: burn, target: enemy, source: me, chance, duration: { turns, tick: 'turnStart' } })
    }

    /**
     * One attack and its Talent: the Talent's hit goes on every Burned enemy of `targets`, judged as they are now; then its energy,
     * heal and E4 Burn on the neighbours of `main`.
     */
    const strike = (ability: 'BASIC' | 'SKILL' | 'ULT', part: HitPart, main: UnitId, targets: readonly UnitId[]) => {
      const onBurned = targets.map((enemy) => ({ enemy, chance: burned(enemy) })).filter((t) => t.chance > 0)
      battle.attack({
        attacker: me,
        ability,
        parts: [
          part,
          ...onBurned.map(({ enemy }): HitPart => ({
            shape: 'single',
            target: enemy,
            scaling: s.talent,
            hit: 1,
            additional: true,
            worldWeight: () => burned(enemy),
          })),
        ],
      })
      for (const { chance } of onBurned) {
        party.gainEnergy(me, TALENT_ENERGY * chance)
        if (lv.major(1)) party.heal(me, TRACE_HEAL * party.get(me).maxHp * chance, me)
        if (e >= 4) for (const neighbour of battle.adjacentEnemies(main)) applyBurn(neighbour, skillBurnTurns, s.dot, chance)
      }
    }

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        const main = battle.primary
        strike('BASIC', { shape: 'single', target: main, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }, main, [main])
      })

    const skill = () =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY)
        const main = battle.primary
        const wasEnhanced = enhanced
        enhanced = false
        pricingEnhanced = wasEnhanced
        try {
          if (wasEnhanced) {
            strike('SKILL', {
              shape: 'blast',
              target: main,
              scaling: s.enhancedMain,
              adjacent: s.enhancedAdjacent,
              hit: 0,
              toughness: TOUGHNESS_SKILL,
              adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
            }, main, [main, ...battle.adjacentEnemies(main)])
          } else {
            strike('SKILL', { shape: 'single', target: main, scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }, main, [main])
          }
        } finally {
          pricingEnhanced = false
        }
        applyBurn(main, skillBurnTurns, s.dot)
      })

    const canUltimate = () => !party.get(me).downed && party.get(me).energy >= MAX_ENERGY - EPSILON

    const ultimate = () =>
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, 0)
        party.gainEnergy(me, ULT_ENERGY)
        const main = battle.primary
        strike('ULT', { shape: 'single', target: main, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT, toughnessHits: [0.3, 0.7] }, main, [main])
        enhanced = true
        if (lv.major(3)) {
          party.gainEnergy(me, TRACE_ENERGY)
          // On her own turn before she acts the advance is taken as lost (IN-GAME CHECK).
          if (timeline.activeTurn?.unit !== me || actedThisTurn) timeline.advance(me, TRACE_ADVANCE)
        }
      })

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me) actedThisTurn = false
    })
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && (action.kind === 'basic' || action.kind === 'skill') && timeline.activeTurn?.unit === me) actedThisTurn = true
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
        /** True while her next Skill is the Enhanced one. */
        enhanced: () => enhanced,
        /** Turns left on her Burn on the primary target, 0 without one. */
        burn_turns: () => timeline.modifiers.get(battle.primary, burn)?.turnsLeft ?? 0,
      },

      attackerState: (enemy) => ({
        characterConditionals: { targetBurned: certain(burned(enemy)), enhancedSkill: pricingEnhanced },
      }),

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (techniques) for (const enemy of battle.enemies.ids) applyBurn(enemy, TECHNIQUE_TURNS, TECHNIQUE_DOT)
      },
    }
  },
}
