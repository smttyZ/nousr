import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { UnitId } from '../engine/events'
import { EXTRA_ABILITY, type ExtraHit } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Serval (1103), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1103`) and ability script
 * (`ability-script.mjs 1103`). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1100/Serval.ts.
 * Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 100. Basic ATK: 100% (110%), +20 energy, +1 Skill Point. Skill: blast 140% / 60% (154% / 66%), +30 energy,
 *   -1 Skill Point, then Shock on every enemy hit for 2 turns. Ultimate: costs 100, then +5; 180% (194.4%) to all enemies;
 *   Shocked enemies' Shock lasts 2 turns longer. Debuffs always land, so B1's +20% base chance changes nothing.
 * - Shock: Lightning DoT of 104% (114.4%) ATK at the start of the enemy's turn (`battle/dots.ts`), counted down after it.
 * - Talent: after she attacks, Lightning Additional DMG of 72% (79.2%) ATK to every Shocked enemy, whoever Shocked it
 *   (script: the `STAT_DOT_Electric` flag).
 * - E1: the Basic ATK also hits one random adjacent enemy for 60% of it, with the same toughness (script).
 * - E2: 4 energy for each enemy the Talent hits (script: inside the per-enemy loop), raised by Energy Regeneration Rate.
 * - E4: the Ultimate Shocks enemies not yet Shocked, BEFORE its damage, so those are extended too (script order).
 * - E6: +30% DMG to Shocked enemies (Fribbels).
 * - B2: 15 energy at the start of battle. B3 (ATK up on defeating an enemy): enemies never die, so Fribbels' switch is off.
 * - Technique: Shock on every enemy for 3 turns, DoT 50% ATK; a later Skill or Ultimate Shock replaces it (the script uses
 *   one modifier for both).
 *
 * Fribbels prices the DoT with a 100% base chance, so its damage is cut by the enemy's Effect RES as for Jiaoqiu.
 *
 * IN-GAME CHECK: whether E4's new Shock is extended by the same Ultimate. Read as yes (script order).
 * IN-GAME CHECK: whether a Skill on an enemy with a longer Shock shortens it to 2 turns. Read as yes (refreshed).
 * IN-GAME CHECK: E1's toughness. Read as the Basic ATK's 30 (script).
 *
 * NOT MODELLED:
 * - The Ultimate extending a Shock that another character inflicted (the script extends every one; only hers here).
 * - The technique's hit (technique damage and toughness stay out).
 * - Shock from a Weakness Break (K7b).
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const START_ENERGY = 15
const E2_ENERGY = 4

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60

const SHOCK_TURNS = 2
const TECHNIQUE_TURNS = 3
const TECHNIQUE_DOT = 0.5
const EXTENSION = 2
const E1_SHARE = 0.6

/** The Shock's debuff id, before `:<her key>`. */
export const SHOCK = 'serval.shock'

const TALENT_HIT: ExtraHit = { id: 'serval.talent', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

export function servalScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skillMain: eidolon >= 3 ? 1.54 : 1.4,
    skillAdjacent: eidolon >= 3 ? 0.66 : 0.6,
    dot: eidolon >= 3 ? 1.144 : 1.04,
    ult: eidolon >= 5 ? 1.944 : 1.8,
    talent: eidolon >= 5 ? 0.792 : 0.72,
  }
}

export const Serval: Kit = {
  characterId: '1103',
  path: 'Erudition',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = servalScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '110301', 0),
      skillMain: base.skillMain * lv.ratio('skill', '110302', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '110302', 1),
      dot: base.dot * lv.ratio('skill', '110302', 4),
      ult: base.ult * lv.ratio('ult', '110303', 0),
      talent: base.talent * lv.ratio('talent', '110304', 0),
    }
    const shock = `${SHOCK}:${me}`
    /** Per enemy, the DoT multiple of the Shock on it (the technique's is its own). */
    const dotScaling = new Map<UnitId, number>()

    battle.dots.define(shock, { types: ['shock'], deal: kernelDot(battle, me, shock, (enemy) => dotScaling.get(enemy) ?? s.dot) })

    const shocked = (enemy: UnitId) => battle.dots.chance(enemy, 'shock')

    const applyShock = (enemy: UnitId, turns = SHOCK_TURNS, scaling = s.dot, chance = 1) => {
      dotScaling.set(enemy, scaling)
      battle.applyDebuff({ id: shock, target: enemy, source: me, chance, duration: { turns, tick: 'turnStart' } })
    }

    // The Talent: after each of her attacks.
    timeline.bus.on('actionUsed', ({ actor, kind }) => {
      if (actor !== me || (kind !== 'basic' && kind !== 'skill' && kind !== 'ultimate')) return
      const targets = battle.enemies.ids.filter((enemy) => shocked(enemy) > 0)
      if (targets.length === 0) return
      const expected = targets.reduce((sum, enemy) => sum + shocked(enemy), 0)
      battle.attack({
        attacker: me,
        ability: EXTRA_ABILITY,
        parts: targets.map((target) => ({
          shape: 'single' as const,
          target,
          scaling: s.talent,
          hit: battle.extraHitIndex(me, TALENT_HIT.id, target),
          additional: true,
          worldWeight: () => shocked(target),
        })),
      })
      if (e >= 2) battle.party.gainEnergy(me, E2_ENERGY * expected)
    })

    const enemyState = (enemy: UnitId) => ({
      characterConditionals: { targetShocked: certain(shocked(enemy)), enemyDefeatedBuff: false },
    })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              const target = battle.primary
              const adjacent = e >= 1 ? battle.adjacentEnemies(target) : []
              const chance = 1 / adjacent.length
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [
                  { shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC },
                  ...adjacent.map((enemy) => ({
                    shape: 'single' as const,
                    scaling: s.basic * E1_SHARE * chance,
                    target: enemy,
                    hit: 0,
                    toughness: TOUGHNESS_BASIC * chance,
                    random: { hits: 1, chance, group: 'e1' },
                  })),
                ],
              })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              const target = battle.primary
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{
                  shape: 'blast',
                  scaling: s.skillMain,
                  adjacent: s.skillAdjacent,
                  target,
                  hit: 0,
                  toughness: TOUGHNESS_SKILL,
                  adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                }],
              })
              for (const enemy of [target, ...battle.adjacentEnemies(target)]) applyShock(enemy)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              battle.party.gainEnergy(me, ULT_ENERGY)
              const enemies = battle.enemies.ids
              if (e >= 4) {
                for (const enemy of enemies) {
                  const had = shocked(enemy)
                  if (!certain(had)) applyShock(enemy, SHOCK_TURNS, s.dot, 1 - had)
                }
              }
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              for (const enemy of enemies) {
                const held = timeline.modifiers.get(enemy, shock)
                if (held) held.turnsLeft = held.turnsLeft! + EXTENSION
              }
            }),
        },
      },

      quantities: {
        /** Turns left on her Shock on the primary target, 0 without one. */
        shock_turns: () => timeline.modifiers.get(battle.primary, shock)?.turnsLeft ?? 0,
      },

      attackerState: (enemy) => ({ ...enemyState(enemy), extraHits: [TALENT_HIT] }),

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (lv.major(2)) battle.party.gainEnergy(me, START_ENERGY)
        if (techniques) for (const enemy of battle.enemies.ids) applyShock(enemy, TECHNIQUE_TURNS, TECHNIQUE_DOT)
      },
    }
  },
}
