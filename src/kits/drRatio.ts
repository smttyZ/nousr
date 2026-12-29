import type { Battle, HitPart, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import type { AttackerState } from './kit'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Dr. Ratio (1305, Hunt, Imaginary), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1305`), the ability
 * script (`ability-script.mjs 1305`) and Fribbels' `conditionals/character/1300/DrRatio.ts`.
 *
 * Numbers are at the maximum levels for the eidolon (E3: Basic 110%, Ultimate 259.2%; E5: Skill 165%, Talent 297%); lower
 * levels scale by the level table (K15a).
 *
 * - Basic ATK: 100%, +20 energy, +1 SP, toughness 30.
 * - Skill: 150%, 1 SP, +30 energy, toughness 60. The Talent's chance is read at the start of the Skill, then Summation
 *   gains a stack per debuff, then the damage, then Inference, then the Follow-Up (script order).
 * - Talent: after the Skill, a 40% fixed chance (+20% per debuff on the target) of a Follow-Up ATK: 270%, +5 energy,
 *   toughness 30. Priced as the expected value: the Follow-Up, its energy, toughness and E4 energy are all scaled by the
 *   chance. An uncertain debuff count is averaged over its distribution (the chance is capped at 100% in each case).
 * - Ultimate (140 energy, +5): Wiseman's Folly on the target (before the damage), then 240%, toughness 90. When a teammate
 *   attacks the Folly target, one Talent Follow-Up on it, 2 times (E6: 3). Only the latest target; the count resets. The
 *   script's status is type "Other": the Folly is NOT a debuff and does not count for anything that counts debuffs.
 * - A teammate is any other ally unit, memosprites included; a battle-event summon (Lightning-Lord) is not (script). A
 *   random-target attack that only may hit the target (chance p) uses p of a charge and launches p of the Follow-Up.
 * - Summation: the script's modifier has no lifetime, so the stacks last for the battle (max 6).
 * - Inference: -10% Effect RES for 2 turns. It only matters here as one more debuff (debuffs always land).
 * - Deduction (Fribbels `enemyDebuffStacks`): 3 or more debuffs, +10% DMG per debuff, max 50%.
 * - E1: Summation max 10 and 4 stacks at the start. E2: each Talent Follow-Up also deals 20% of ATK Additional DMG per
 *   debuff on the target, at most 4. E4: +15 energy per Follow-Up. E6: +1 Folly use; Follow-Up DMG +50% (Fribbels).
 * - Technique: every enemy gets -15% SPD for 2 turns (a debuff).
 *
 * IN-GAME CHECK (docs/in-game-checks.md): the script also ignores teammates' attacks made during Dr. Ratio's own turn for the
 * Folly; the text does not say so and the kit does not do it. Inference's 2 turns are counted at the enemy's turn end.
 *
 * NOT MODELLED:
 * - The Technique's battle entry (no technique damage; only the SPD cut).
 * - The Follow-Up moving to another enemy when its target dies, and the Folly moving with it (enemies never die).
 * - Crowd control stopping the Follow-Up (allies are never crowd-controlled).
 */

const MAX_ENERGY = 140
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 5
const E4_ENERGY = 15

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const TOUGHNESS_FUA = 30

export const SUMMATION_MAX = 6
export const SUMMATION_MAX_E1 = 10
export const E1_START_STACKS = 4
export const TALENT_CHANCE = 0.4
export const TALENT_CHANCE_PER_DEBUFF = 0.2
export const FOLLY_USES = 2
export const FOLLY_USES_E6 = 3
export const E2_MAX_HITS = 4
const E2_SCALING = 0.2
const INFERENCE_TURNS = 2
const TECHNIQUE_SPD_CUT = 0.15
const TECHNIQUE_TURNS = 2
/** Fribbels' `enemyDebuffStacks` slider ends here; Deduction is capped there anyway. */
const DEDUCTION_SLIDER_MAX = 5

export const FOLLY = 'drRatio.wisemans_folly'
export const INFERENCE = 'drRatio.inference'
export const TECHNIQUE_SLOW = 'drRatio.technique_slow'

/** Multiples at the maximum level for this eidolon. */
export function drRatioScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    skill: eidolon >= 5 ? 1.65 : 1.5,
    ult: eidolon >= 3 ? 2.592 : 2.4,
    talent: eidolon >= 5 ? 2.97 : 2.7,
  }
}

export const DrRatio: Kit = {
  characterId: '1305',
  path: 'Hunt',
  element: 'Imaginary',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = drRatioScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '130501', 0),
      skill: max.skill * lv.ratio('skill', '130502', 0),
      ult: max.ult * lv.ratio('ult', '130503', 0),
      talent: max.talent * lv.ratio('talent', '130504', 0),
    }
    const id = (name: string) => `${name}:${me}`
    const maxStacks = e >= 1 ? SUMMATION_MAX_E1 : SUMMATION_MAX
    const follyUses = e >= 6 ? FOLLY_USES_E6 : FOLLY_USES

    let summation = 0
    let folly = 0
    /** The Follow-Up the Skill has earned, launched once the Skill is over. */
    let pending: { target: UnitId, weight: number } | undefined

    const downed = () => battle.party.get(me).downed
    const follyEnemy = (): UnitId | undefined => battle.enemies.ids.find((enemy) => timeline.modifiers.has(enemy, id(FOLLY)))
    const removeFolly = () => {
      for (const enemy of battle.enemies.ids) timeline.modifiers.remove(enemy, id(FOLLY))
      folly = 0
    }

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and Dr. Ratio's abilities target enemies`)
      return target
    }

    const followUp = (target: UnitId, weight: number) => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        const parts: HitPart[] = [{ shape: 'single', target, hit: 0, scaling: s.talent * weight, toughness: TOUGHNESS_FUA * weight }]
        // E2's Additional DMG: one instance per debuff on the target, up to 4, counted as the Follow-Up starts.
        if (e >= 2) {
          parts.push({
            shape: 'single',
            target,
            hit: 1,
            scaling: E2_SCALING * weight,
            additional: true,
            worldWeight: () => Math.min(E2_MAX_HITS, battle.debuffCount(target)),
          })
        }
        battle.attack({ attacker: me, ability: 'FUA', parts })
        battle.party.gainEnergy(me, FUA_ENERGY * weight)
        if (e >= 4) battle.party.gainEnergy(me, E4_ENERGY * weight)
      })
    }

    // The Skill's Follow-Up is queued inside the Skill, so it comes before other allies' reactions to the Skill.
    timeline.bus.on(
      'actionUsed',
      (action: EngineEvents['actionUsed']) => {
        if (action.actor !== me || action.kind !== 'skill' || pending === undefined) return
        const { target, weight } = pending
        pending = undefined
        if (!downed()) followUp(target, weight)
      },
      { priority: 1 },
    )

    // Wiseman's Folly: after a teammate attacks its target.
    timeline.bus.on('actionUsed', (action) => {
      if ((action.owner ?? action.actor) === me || action.kind === 'trigger' || action.summon !== undefined || downed()) return
      const target = follyEnemy()
      if (target === undefined) return
      const weight = Math.min(action.hitChance[target] ?? 0, folly)
      if (!(weight > 1e-9)) return
      folly -= weight
      if (folly <= 1e-9) removeFolly()
      followUp(target, weight)
    })

    timeline.bus.on('unitDowned', (event) => {
      if (event.unit === me) removeFolly()
    })

    const state = (enemy: UnitId): AttackerState => {
      const debuffs = battle.debuffCount(enemy)
      // Fribbels always applies Deduction: +10% per debuff from 3, at most 50%.
      const deduction = debuffs >= 3 ? Math.min(0.5, 0.1 * debuffs) : 0
      return {
        characterConditionals: {
          enemyDebuffStacks: Math.min(DEDUCTION_SLIDER_MAX, debuffs),
          summationStacks: summation,
        },
        injectedBuffs:
          !lv.major(3) && deduction > 0
            ? [{ stat: 'DMG_PERCENT', value: -deduction, target: 'self', label: 'Deduction locked' }]
            : [],
      }
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', target: enemy, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            })
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              const distribution = battle.debuffCountDistribution(enemy)
              const chance = distribution.reduce((sum, p, k) => sum + p * Math.min(1, TALENT_CHANCE + TALENT_CHANCE_PER_DEBUFF * k), 0)
              if (lv.major(1)) {
                // Expected stacks: the cap applies to each possible count, not to the average.
                summation = distribution.reduce((sum, p, k) => sum + p * Math.min(maxStacks, summation + k), 0)
              }
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', target: enemy, scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }] })
              if (lv.major(2)) {
                battle.applyDebuff({ id: id(INFERENCE), target: enemy, source: me, duration: { turns: INFERENCE_TURNS, tick: 'turnEnd' } })
              }
              pending = { target: enemy, weight: chance }
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              removeFolly()
              timeline.modifiers.apply({ id: id(FOLLY), target: enemy, source: me })
              folly = follyUses
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', target: enemy, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              battle.party.gainEnergy(me, ULT_ENERGY)
            })
          },
        },
      },

      quantities: {
        summation: () => summation,
        folly: () => folly,
      },

      attackerState: state,
      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (e >= 1 && lv.major(1)) summation = E1_START_STACKS
        if (!techniques) return
        for (const enemy of battle.enemies.ids) {
          timeline.modifiers.apply({
            id: id(TECHNIQUE_SLOW),
            target: enemy,
            source: me,
            debuff: true,
            spdPct: -TECHNIQUE_SPD_CUT,
            duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' },
          })
        }
      },
    }
  },
}
