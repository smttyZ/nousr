import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Firefly, buffed version 1 (game id 1310, ability_version 1, Fribbels id 1310b1), from the 4.7 in-game text
 * (`node tools/gamedata/kit-text.mjs 1310 --version 1`). Script: `ability-script.mjs 1310 --version 1`. Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1300/FireflyB1.ts. Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 240. Basic ATK: 100% ATK (110%), +20 energy, +1 SP. Skill: -1 SP, consumes 40% Max HP (down to 1), regenerates a
 *   fixed 60% (62%) of Max Energy, 200% (220%) ATK, then this unit's next action advances 25% (script: `OnAfterSkillUse`).
 * - Ultimate (240 energy, +5): Complete Combustion, action advanced 100%, a countdown unit (SPD 70) on the Action Order;
 *   SPD +60 (+66). When the countdown's turn starts the state ends. No Ultimate inside the state.
 * - Enhanced Basic ATK: +1 SP, heals 20% Max HP, 200% (220%) ATK, toughness 45. Enhanced Skill: -1 SP, heals 25% Max HP,
 *   Fire Weakness (2 turns) on the target and its neighbours, (200% (220%) + 0.2 x Break Effect) ATK to the target and
 *   (100% (110%) + 0.1 x Break Effect) ATK to the neighbours, Break Effect capped at 360%, toughness 90 / 45. Neither gives energy.
 *   Weakness Break Efficiency +50% and Break DMG +20% (22%) come from Fribbels while the state is on.
 * - Talent: DMG taken reduced by up to 40% (44%), linear in missing HP and full at 20% HP (script); full in the state. Effect
 *   RES +30% in the state. Energy below 50% at battle start is filled to 50%.
 * - Traces: B1 Break Effect +25% in the state (Fribbels); a Weakness Break by an Enhanced Basic ATK or Skill delays the
 *   countdown 10%, at most 3 times per state. B2 Super Break DMG in the state: 100% at 150% Break Effect, 150% at 300%
 *   (`battle.superBreak`; Fribbels' switch stays off). B3 ATK above 1800 to Break Effect (Fribbels).
 * - E1: the Enhanced Skill ignores 15% DEF and costs no SP. E2: a Weakness Break by an Enhanced Basic ATK or Skill gives an
 *   extra turn, once until her next regular turn. E4, E6: Fribbels (Effect RES, Fire RES PEN, Break Efficiency).
 *
 * Where the sources differ:
 * - E1's DEF ignore: the text and script (`Rank01`, Skill21 only) give it to the Enhanced Skill; Fribbels gives it to every hit
 *   in the state. The kit switches `e1DefShred` on only during the Enhanced Skill (its Break and Super Break DMG included).
 * - Fribbels has no hit for the neighbours: the kit prices them with the main hit's price per 100% and their own multiple.
 * - The script's Ultimate (`Skill03_Phase02`, ModifySPNew AddRatio 1) refills energy to full; the text does not say so and the
 *   game's rotation (two Skills before the next Ultimate) contradicts it surviving the state. The kit follows the text.
 *
 * IN-GAME CHECK: energy right after the Ultimate and right after the state ends (the script's refill above).
 * IN-GAME CHECK: an Ultimate used during her own turn, before she acts: the engine gives her this turn and then the advanced one.
 * IN-GAME CHECK: whether the Fire Weakness implant counts as a debuff for "inflicted a debuff" and debuff counts (read as yes),
 *   and whether its 2 turns count down at the end of the enemy's turn (read as yes).
 * IN-GAME CHECK: whether the self heals are raised by her Outgoing Healing Boost (read as yes).
 *
 * NOT MODELLED:
 * - The Fire Weakness implant's effect on toughness and RES (the battle has no per-enemy weaknesses). With `weaknesses: 'all'` or
 *   a list holding Fire it changes nothing; otherwise the Enhanced Skill stops with an error.
 * - The technique (its attack, toughness and Weakness implant), as for the other kits (decision of 2026-11-12).
 * - The Talent's dispel of debuffs at full energy (allies carry none), and the Talent's Effect RES below the maximum Talent level.
 * - E2 on defeating an enemy (enemies never die, S6).
 */

const MAX_ENERGY = 240
const BASIC_ENERGY = 20
const ULT_ENERGY = 5
const START_ENERGY_SHARE = 0.5
const SKILL_HP_COST = 0.4
const SKILL_ADVANCE = 0.25
const ULT_ADVANCE = 1
const COUNTDOWN_SPD = 70
const HEAL_BASIC = 0.2
const HEAL_SKILL = 0.25
const BE_COEFFICIENT = 0.2
const BE_COEFFICIENT_ADJACENT = 0.1
const BE_CAP = 3.6
const WEAKNESS_TURNS = 2
/** Talent: the DMG reduction is full once this much HP is missing (HP at 20%). */
const DR_FULL_AT_MISSING = 0.8
const B1_BE = 0.25
const B1_DELAY = 0.1
const B1_MAX_DELAYS = 3
const SUPER_BREAK_LOW = { breakEffect: 1.5, ratio: 1 }
const SUPER_BREAK_HIGH = { breakEffect: 3, ratio: 1.5 }
const EPSILON = 1e-9

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ENHANCED_BASIC = 45
const TOUGHNESS_ENHANCED_SKILL = 90
const TOUGHNESS_ENHANCED_ADJACENT = 45
/** Hit splits from the script. */
const SKILL_SPLIT = [0.4, 0.6]
const ENHANCED_SPLIT = [0.15, 0.15, 0.15, 0.15, 0.4]

/** Multiples and values by eidolon (E3: Skill and Basic ATK; E5: Ultimate and Talent). */
export function fireflyScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    enhancedBasic: eidolon >= 3 ? 2.2 : 2.0,
    skill: eidolon >= 3 ? 2.2 : 2.0,
    skillEnergy: eidolon >= 3 ? 0.62 : 0.6,
    enhancedMain: eidolon >= 3 ? 2.2 : 2.0,
    enhancedAdjacent: eidolon >= 3 ? 1.1 : 1.0,
    spd: eidolon >= 5 ? 66 : 60,
    damageReduction: eidolon >= 5 ? 0.44 : 0.4,
  }
}

/** The countdown's unit id for a member key. */
export const countdownId = (me: string): UnitId => `${me}.complete_combustion`
export const FIRE_WEAKNESS = 'firefly.fire_weakness'
export const SPD_MODIFIER = 'firefly.complete_combustion_spd'

export const Firefly: Kit = {
  characterId: '1310',
  path: 'Destruction',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  // The buffed version (Nova Flare, Fribbels' 1310b1). The original kit is a different kit (K13).
  abilityVersions: [1],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = fireflyScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '1131001', 0),
      enhancedBasic: base.enhancedBasic * lv.ratio('basic', '1131008', 0),
      skill: base.skill * lv.ratio('skill', '1131002', 0),
      skillEnergy: base.skillEnergy + lv.delta('skill', '1131002', 2),
      enhancedMain: base.enhancedMain * lv.ratio('skill', '1131009', 0),
      enhancedAdjacent: base.enhancedAdjacent * lv.ratio('skill', '1131009', 1),
      spd: base.spd + lv.delta('ult', '1131003', 2),
      damageReduction: base.damageReduction + lv.delta('talent', '1131004', 0),
    }
    const vulnerabilityDelta = lv.delta('ult', '1131003', 0)
    const spdDelta = lv.delta('ult', '1131003', 2)
    const countdown = countdownId(me)
    const weakness = `${FIRE_WEAKNESS}:${me}`
    const drKey = `firefly.talent:${me}`

    let combustion = false
    /** B1: countdown delays used in this state. */
    let delays = 0
    /** E2: whether the extra turn is used up until her next regular turn. */
    let e2Used = false
    /** The enhanced attack being resolved, for the Weakness Break triggers. */
    let attacking = false
    /** True from the Enhanced Skill's start to the end of its action, Super Break included (E1's DEF ignore). */
    let enhancedSkill = false

    const breakEffect = () => battle.combatStats(me).BE

    const syncReduction = () => {
      const state = party.get(me)
      const missing = Math.max(0, 1 - state.hp / state.maxHp)
      const share = combustion ? 1 : Math.min(1, missing / DR_FULL_AT_MISSING)
      party.setDamageReduction(me, drKey, share > EPSILON ? share * s.damageReduction : undefined)
    }

    timeline.bus.on('hpLost', ({ unit }) => {
      if (unit === me) syncReduction()
    })
    timeline.bus.on('healed', ({ unit }) => {
      if (unit === me) syncReduction()
    })

    const endCombustion = () => {
      if (!combustion) return
      combustion = false
      e2Used = false
      delays = 0
      timeline.modifiers.remove(me, SPD_MODIFIER)
      battle.removeSummon(countdown)
      syncReduction()
    }

    const startCombustion = () => {
      combustion = true
      delays = 0
      e2Used = false
      timeline.modifiers.apply({ id: SPD_MODIFIER, target: me, source: me, spdFlat: s.spd })
      timeline.advance(me, ULT_ADVANCE)
      battle.addSummon({ id: countdown, owner: me, baseSpd: COUNTDOWN_SPD, takeTurn: endCombustion })
      syncReduction()
    }

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) endCombustion()
    })

    // E2: the once-per-turn limit resets at the start of her own turn; an extra turn is not one (script: `OnPhase1`).
    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me && !turn.extra) e2Used = false
    })

    timeline.bus.on('weaknessBroken', ({ attacker }) => {
      if (attacker !== me || !attacking || !combustion) return
      if (lv.major(1) && delays < B1_MAX_DELAYS && timeline.has(countdown)) {
        delays += 1
        timeline.delay(countdown, B1_DELAY)
      }
      if (e >= 2 && !e2Used) {
        e2Used = true
        battle.grantExtraTurn(me)
      }
    })

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me) enhancedSkill = false
    })

    // B2: Super Break DMG.
    battle.superBreak.grant(`firefly.super_break:${me}`, ({ attacker }) => {
      if (attacker !== me || !combustion || !lv.major(2)) return 0
      const be = breakEffect()
      if (be >= SUPER_BREAK_HIGH.breakEffect - EPSILON) return SUPER_BREAK_HIGH.ratio
      return be >= SUPER_BREAK_LOW.breakEffect - EPSILON ? SUPER_BREAK_LOW.ratio : 0
    })

    const attack = (ability: 'BASIC' | 'SKILL', parts: HitPart[]) => battle.attack({ attacker: me, ability, parts })

    const heal = (share: number) => {
      party.heal(me, share * party.get(me).maxHp * (1 + battle.combatStats(me).OHB), me)
    }

    const basic = () => {
      battle.gainSkillPoints(1)
      party.gainEnergy(me, BASIC_ENERGY)
      attack('BASIC', [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }])
    }

    const enhancedBasic = () => {
      battle.gainSkillPoints(1)
      heal(HEAL_BASIC)
      attacking = true
      try {
        attack('BASIC', [{ shape: 'single', scaling: s.enhancedBasic, hit: 0, toughness: TOUGHNESS_ENHANCED_BASIC, toughnessHits: ENHANCED_SPLIT }])
      } finally {
        attacking = false
      }
    }

    const skill = () => {
      battle.spendSkillPoints(1)
      party.consumeHp(me, SKILL_HP_COST * party.get(me).maxHp, me)
      party.gainEnergy(me, s.skillEnergy * MAX_ENERGY, { fixed: true })
      attack('SKILL', [{ shape: 'single', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL, toughnessHits: SKILL_SPLIT }])
      timeline.advance(me, SKILL_ADVANCE)
    }

    const enhancedSkillUse = () => {
      const { weaknesses } = battle
      if (weaknesses !== 'all' && !weaknesses.includes('Fire')) {
        throw new Error(
          `NOT MODELLED: Firefly's Enhanced Skill implants Fire Weakness, which changes toughness and RES when the scenario's ` +
            `weaknesses (${weaknesses.join(', ') || 'none'}) lack Fire. The battle has no per-enemy weaknesses. Use weaknesses "all" or a list with Fire.`,
        )
      }
      if (e < 1) battle.spendSkillPoints(1)
      enhancedSkill = true
      heal(HEAL_SKILL)
      const target = battle.primary
      for (const enemy of [target, ...battle.adjacentEnemies(target)]) {
        battle.applyDebuff({ id: weakness, target: enemy, source: me, duration: { turns: WEAKNESS_TURNS, tick: 'turnEnd' } })
      }
      const be = Math.min(BE_CAP, breakEffect())
      attacking = true
      try {
        attack('SKILL', [{
          shape: 'blast',
          scaling: s.enhancedMain + BE_COEFFICIENT * be,
          adjacent: s.enhancedAdjacent + BE_COEFFICIENT_ADJACENT * be,
          hit: 0,
          toughness: TOUGHNESS_ENHANCED_SKILL,
          adjacentToughness: TOUGHNESS_ENHANCED_ADJACENT,
          toughnessHits: ENHANCED_SPLIT,
        }])
      } finally {
        attacking = false
      }
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(me, 'basic', 'basic', () => (combustion ? enhancedBasic() : basic())),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 || (combustion && e >= 1),
          use: () => battle.performAction(me, 'skill', 'skill', () => (combustion ? enhancedSkillUse() : skill())),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !combustion && party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              startCombustion()
            }),
        },
      },

      quantities: {
        complete_combustion: () => combustion,
        countdown_delays: () => delays,
        e2_ready: () => e >= 2 && !e2Used,
      },

      attackerState: () => ({
        characterConditionals: {
          enhancedStateActive: combustion,
          enhancedStateSpdBuff: combustion,
          // Super Break is dealt by `battle.superBreak`.
          superBreakDmg: false,
          atkToBeConversion: lv.major(3),
          talentDmgReductionBuff: combustion,
          e1DefShred: enhancedSkill,
          e4ResBuff: true,
          e6Buffs: true,
        },
        injectedBuffs: combustion
          ? [
              ...levelBuff('VULNERABILITY', vulnerabilityDelta, 'self', 'Firefly Ultimate Break DMG', { damageType: 'BREAK' }),
              ...levelBuff('VULNERABILITY', vulnerabilityDelta, 'self', 'Firefly Ultimate Super Break DMG', { damageType: 'SUPER_BREAK' }),
              ...levelBuff('SPD', spdDelta, 'self', 'Firefly Ultimate SPD'),
              // Fribbels gives B1's Break Effect whether or not the trace is unlocked.
              ...(lv.major(1) ? [] : [{ stat: 'BREAK_EFFECT' as const, value: -B1_BE, target: 'self' as const, label: 'Firefly B1 locked' }]),
            ]
          : [],
      }),

      // Nothing of hers reaches a teammate.
      teammateState: () => ({}),

      onBattleStart: () => {
        const missing = START_ENERGY_SHARE * MAX_ENERGY - party.get(me).energy
        if (missing > 0) party.gainEnergy(me, missing, { fixed: true })
        syncReduction()
      },
    }
  },
}
