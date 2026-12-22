import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Trailblazer (Destruction; 8001 and 8002, the same kit: identical kit text, and their scripts differ only in modifier names and
 * visuals), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 8001`), the ability script (`ability-script.mjs 8001`)
 * and Fribbels' `TrailblazerDestruction.ts` (conditionals/character/8000). Physical, 120 energy. Values are E0 (E3 / E5 in brackets).
 *
 * - Basic 100% (110%), +20 energy, +1 SP, toughness 30. Skill blast 125% (137.5%) on the target and its neighbours, +30, -1 SP,
 *   toughness 60 / 30.
 * - Ultimate, 120 energy, then +5, two modes: "Farewell Hit" 450% (480%) on one, toughness 90; "RIP Home Run" 270% (288%) and 162%
 *   (172.8%) adjacent, toughness 60 / 60.
 * - WHICH MODE: the engine's Ultimate window only runs an action named `ultimate`, and a scenario has no place to say which mode.
 *   Until the maintainer decides (a design question), `ultimate` uses Home Run when there is more than one enemy (it deals more in
 *   total then) and Farewell Hit against a lone enemy.
 * - Talent: each Weakness Break he inflicts: ATK +20% (22%), 2 stacks, for the rest of the battle (Fribbels' `talentStacks`). It is
 *   on as soon as the break happens (script: OnTriggerBreak), so a Skill's main hit that breaks gives it to the adjacent hits.
 * - B1: 15 energy at battle start (raised by ERR). B2: DEF +10% per Talent stack (Fribbels, inside `talentStacks`). B3: DMG +25% on
 *   the TARGET of the Skill and of Home Run only (script: the modifier is removed before the adjacent hits). Fribbels gives it to the
 *   whole Skill ability, so the kit attacks in two calls and injects -25% for the neighbours.
 * - E2: after an attack that hits an enemy with Physical Weakness, heals 5% of his ATK (with Outgoing Healing). E4: CRIT Rate +25%
 *   against Weakness Broken enemies (Fribbels reads the enemy's broken state).
 * - Technique: every ally healed 15% of its Max HP (with Outgoing Healing) at battle start.
 *
 * IN-GAME CHECK: E2's heal is raised by Outgoing Healing Boost (the script's plain HealHP). Read as yes, the Technique too.
 *
 * NOT MODELLED:
 * - E1 and E6 (and the defeat part of anything): enemies never die.
 * - E2 against a Physical Weakness implanted by anyone but Boothill (the engine has no per-enemy weakness list).
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const B1_ENERGY = 15
const MAX_STACKS = 2
const B2_DEF = 0.1
const B3_DMG = 0.25
const E2_HEAL = 0.05
const TECHNIQUE_HEAL = 0.15

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT_SINGLE = 90
const TOUGHNESS_ULT_BLAST = 60

const EPS = 1e-9

export function trailblazerDestructionScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l5 ? 1.1 : 1.0,
    skill: l3 ? 1.375 : 1.25,
    ultSingle: l5 ? 4.8 : 4.5,
    ultMain: l5 ? 2.88 : 2.7,
    ultAdjacent: l5 ? 1.728 : 1.62,
  }
}

/** The kit under one of the two character ids; their ability ids differ (800101 / 800201), their numbers do not. */
function trailblazerDestruction(characterId: '8001' | '8002'): Kit {
  const skillId = (n: string) => `${characterId}${n}`
  return {
    characterId,
    path: 'Destruction',
    element: 'Physical',
    maxEnergy: MAX_ENERGY,
    abilityVersions: [0],
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party } = battle
      const me = self.key
      const e = self.eidolon
      const lv = levelsOf(self)
      const base = trailblazerDestructionScalings(e)
      const s = {
        basic: base.basic * lv.ratio('basic', skillId('01'), 0),
        skill: base.skill * lv.ratio('skill', skillId('02'), 0),
        ultSingle: base.ultSingle * lv.ratio('ult', skillId('08'), 0),
        ultMain: base.ultMain * lv.ratio('ult', skillId('09'), 0),
        ultAdjacent: base.ultAdjacent * lv.ratio('ult', skillId('09'), 1),
      }
      const atkDelta = lv.delta('talent', skillId('04'), 0)

      let stacks = 0
      /** The part of the action being priced that decides whether trace B3 applies. */
      let pricing: 'target' | 'adjacent' | undefined

      timeline.bus.on('weaknessBroken', ({ attacker }) => {
        if (attacker === me) stacks = Math.min(MAX_STACKS, stacks + 1)
      })

      const weakToPhysical = (enemy: UnitId) =>
        battle.weaknesses === 'all' || battle.weaknesses.includes('Physical') ||
        battle.anyPresent(enemy, (m) => m.id.startsWith('boothill.physical_weakness')) > 0

      /** E2, after an attack on `hit`. */
      const afterAttack = (hit: readonly UnitId[]) => {
        if (e < 2 || !hit.some(weakToPhysical)) return
        const stats = battle.combatStats(me)
        party.heal(me, E2_HEAL * stats.ATK * (1 + stats.OHB), me)
      }

      /** The target's hit, then the neighbours' (the order of the script), both as one action. */
      const blast = (ability: 'SKILL' | 'ULT', main: number, adjacent: number, mainToughness: number, adjacentToughness: number) => {
        const target = battle.primary
        const neighbours = battle.adjacentEnemies(target)
        try {
          pricing = 'target'
          battle.attack({ attacker: me, ability, parts: [{ shape: 'single', target, scaling: main, hit: 0, toughness: mainToughness }] })
          if (neighbours.length > 0) {
            pricing = 'adjacent'
            battle.attack({
              attacker: me,
              ability,
              parts: neighbours.map((n) => ({ shape: 'single' as const, target: n, scaling: adjacent, hit: 0, toughness: adjacentToughness })),
            })
          }
        } finally {
          pricing = undefined
        }
        afterAttack([target, ...neighbours])
      }

      const basic = () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        const target = battle.primary
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', target, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
        afterAttack([target])
      }

      const skill = () => {
        battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY)
        blast('SKILL', s.skill, s.skill, TOUGHNESS_SKILL, TOUGHNESS_SKILL_ADJACENT)
      }

      const ultimate = () => {
        party.setEnergy(me, 0)
        party.gainEnergy(me, ULT_ENERGY)
        if (battle.enemies.ids.length > 1) {
          blast('ULT', s.ultMain, s.ultAdjacent, TOUGHNESS_ULT_BLAST, TOUGHNESS_ULT_BLAST)
          return
        }
        const target = battle.primary
        battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', target, scaling: s.ultSingle, hit: 0, toughness: TOUGHNESS_ULT_SINGLE }] })
        afterAttack([target])
      }

      return {
        actions: {
          basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(me, 'basic', 'basic', basic) },
          skill: { kind: 'skill', canUse: () => battle.skillPoints >= 1, use: () => battle.performAction(me, 'skill', 'skill', skill) },
          ultimate: {
            kind: 'ultimate',
            canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
            use: () => battle.performAction(me, 'ultimate', 'ultimate', ultimate),
          },
        },

        quantities: {
          talent_stacks: () => stacks,
        },

        attackerState: () => {
          const injected: InjectedBuff[] = levelBuff('ATK_PERCENT', atkDelta * stacks, 'self', 'Trailblazer Talent ATK')
          if (!lv.major(2) && stacks > 0) {
            injected.push({ stat: 'DEF_PERCENT', value: -B2_DEF * stacks, target: 'self', label: 'Trailblazer trace B2 locked' })
          }
          // Fribbels puts B3 on every Skill hit: cancel it where the text does not have it.
          if (pricing === 'adjacent' || !lv.major(3)) {
            injected.push({ stat: 'DMG_PERCENT', value: -B3_DMG, target: 'self', abilityKind: 'SKILL', label: 'Trailblazer trace B3 is for the target only' })
          }
          return {
            characterConditionals: {
              talentStacks: stacks,
              // For the Ultimate Fribbels has B3 only with this switch: on for Home Run's target alone.
              enhancedUlt: pricing === 'target' && lv.major(3),
            },
            injectedBuffs: injected,
          }
        },

        teammateState: () => ({}),

        onBattleStart: ({ techniques }) => {
          if (lv.major(1)) party.gainEnergy(me, B1_ENERGY)
          if (techniques) {
            const boost = 1 + battle.combatStats(me).OHB
            for (const member of battle.members) {
              if (!party.get(member.key).downed) party.heal(member.key, TECHNIQUE_HEAL * party.get(member.key).maxHp * boost, me)
            }
          }
        },
      }
    },
  }
}

export const TrailblazerDestruction: Kit = trailblazerDestruction('8001')
/** The same kit under the other id (8002). */
export const TrailblazerDestructionStelle: Kit = trailblazerDestruction('8002')
