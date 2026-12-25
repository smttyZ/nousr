import type { Battle, HitPart, Member } from '../battle/battle'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Argenti (1302), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1302`), the ability script
 * (`ability-script.mjs 1302`) and Fribbels' `Argenti.ts` (conditionals/character/1300). Erudition, Physical, 180 energy.
 * Values below are E0 (E3 / E5 in brackets).
 *
 * - Basic 100% (110%), +20 energy, +1 SP, toughness 30. Skill 120% (132%) on all, +30, -1 SP, toughness 30 each.
 * - Ultimate (90 energy): 160% (172.8%) on all, toughness 60, +5. Enhanced Ultimate (180): 280% (302.4%) on all, toughness 60, then 6
 *   extra hits of 95% (102.6%) on random enemies (K22: a bounce), toughness 15 each, +5. Both CONSUME their cost (the rest stays).
 * - One `ultimate` action is both, as one button is in game: the script maps the button to the enhanced Ultimate while energy is 180
 *   or more (`MAvatar_Argenti_00_UltraSkillPrepare`, OnSPChange), so the 90 one is not available then. A policy that wants only the
 *   enhanced one writes `when: [{ what: 'argenti.energy', min: 180 }]`.
 * - Talent: per enemy hit by Basic / Skill / Ultimate (each enemy once, however often the bounces hit it): 3 energy (raised by Energy
 *   Regeneration Rate) and 1 Apotheosis (CRIT Rate 2.5% (2.8%), 10 stacks, E4: 12), BOTH before the damage (script order: ModifySPNew,
 *   AddModifier, then DamageByAttackProperty), so the attack itself has the new stacks.
 * - B1: 1 stack at the start of his turn. B2: 2 energy per enemy entering (battle start; raised by ERR). B3: +15% DMG against enemies
 *   at 50% HP or less (Fribbels' `enemyHp50`, read from the enemy's HP; enemies never die, so it stays on).
 * - E1: CRIT DMG +4% per stack (Fribbels). E2: Ultimate with 3+ enemies: ATK +40% for 1 turn, the Ultimate included (script:
 *   OnBeforeSkillUse). E4: 2 stacks at battle start. E6: Ultimates ignore 30% DEF (Fribbels).
 * - Technique: 15 energy at battle start (raised by ERR). Its hit is technique damage, left out as for the other kits.
 *
 * IN-GAME CHECK: E2's "1 turn" is counted at the end of his turns, and an Ultimate used on his own turn does not count that turn
 * (the script names no moment).
 * IN-GAME CHECK: whether Energy from the Talent, B2 and the Technique is raised by Energy Regeneration Rate (script: plain
 * `ModifySPNew`, text "regenerates"). Read as yes.
 *
 * NOT MODELLED:
 * - The Technique's Attack hit (80% ATK) and Daze.
 * - Waves (S6): B2 and the Technique count only the first wave.
 * - The order the extra hits pick enemies in (the script marks enemies to spread them out): priced as independent random hits.
 */

export const MAX_ENERGY = 180
const ULT_COST = 90
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TALENT_ENERGY = 3
const B2_ENERGY = 2
const TECHNIQUE_ENERGY = 15
const BASE_MAX_STACKS = 10
const E4_EXTRA_STACKS = 2
const E4_START_STACKS = 2
const E2_MIN_ENEMIES = 3
const E2_TURNS = 1
const EXTRA_HITS = 6

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_EXTRA_HIT = 15

const EPS = 1e-9

/** Id before `:<his key>`. */
export const E2_ATK = 'argenti.e2_atk'

export function argentiScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 1.32 : 1.2,
    ult: eidolon >= 5 ? 1.728 : 1.6,
    enhanced: eidolon >= 5 ? 3.024 : 2.8,
    extraHit: eidolon >= 5 ? 1.026 : 0.95,
  }
}

export const Argenti: Kit = {
  characterId: '1302',
  path: 'Erudition',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = argentiScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '130201', 0),
      skill: base.skill * lv.ratio('skill', '130202', 0),
      ult: base.ult * lv.ratio('ult', '130203', 0),
      enhanced: base.enhanced * lv.ratio('ult', '130214', 0),
      extraHit: base.extraHit * lv.ratio('ult', '130214', 2),
    }
    const crDelta = lv.delta('talent', '130204', 1)
    const maxStacks = BASE_MAX_STACKS + (e >= 4 ? E4_EXTRA_STACKS : 0)
    const e2Atk = `${E2_ATK}:${me}`

    let stacks = 0
    /** Whether the Ultimate being priced is the enhanced one. */
    let enhancedInFlight = false

    const addStacks = (n: number) => {
      stacks = Math.min(maxStacks, stacks + n)
    }
    /** The Talent, for an attack that is about to hit `enemies` enemies. */
    const talent = (enemies: number) => {
      addStacks(enemies)
      party.gainEnergy(me, TALENT_ENERGY * enemies)
    }

    timeline.bus.on('turnStart', ({ unit }) => {
      if (unit === me && lv.major(1) && !party.get(me).downed) addStacks(1)
    })

    const basic = () => {
      battle.gainSkillPoints(1)
      party.gainEnergy(me, BASIC_ENERGY)
      talent(1)
      battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
    }

    const skill = () => {
      battle.spendSkillPoints(1)
      party.gainEnergy(me, SKILL_ENERGY)
      talent(battle.enemies.ids.length)
      battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }] })
    }

    const ultimate = () => {
      const energy = party.get(me).energy
      const enhanced = energy >= MAX_ENERGY - EPS
      party.setEnergy(me, energy - (enhanced ? MAX_ENERGY : ULT_COST))
      party.gainEnergy(me, ULT_ENERGY)
      const enemies = battle.enemies.ids.length
      if (e >= 2 && enemies >= E2_MIN_ENEMIES) {
        timeline.modifiers.apply({ id: e2Atk, target: me, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
      }
      talent(enemies)
      const parts: HitPart[] = [{ shape: 'aoe', scaling: enhanced ? s.enhanced : s.ult, hit: 0, toughness: TOUGHNESS_ULT }]
      if (enhanced) parts.push({ shape: 'bounce', scaling: s.extraHit, hits: EXTRA_HITS, hit: 0, toughness: TOUGHNESS_EXTRA_HIT })
      enhancedInFlight = enhanced
      try {
        battle.attack({ attacker: me, ability: 'ULT', parts })
      } finally {
        enhancedInFlight = false
      }
    }

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(me, 'basic', 'basic', basic) },
        skill: { kind: 'skill', canUse: () => battle.skillPoints >= 1, use: () => battle.performAction(me, 'skill', 'skill', skill) },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= ULT_COST - EPS,
          use: () => battle.performAction(me, 'ultimate', 'ultimate', ultimate),
        },
      },

      quantities: {
        apotheosis: () => stacks,
        enhanced_ult: () => party.get(me).energy >= MAX_ENERGY - EPS,
      },

      attackerState: (enemy) => {
        const hp = battle.enemyHp(enemy)
        return {
          characterConditionals: {
            talentStacks: stacks,
            ultEnhanced: enhancedInFlight,
            ultEnhancedExtraHits: EXTRA_HITS,
            e2UltAtkBuff: timeline.modifiers.has(me, e2Atk),
            enemyHp50: lv.major(3) && hp.current / hp.max <= 0.5 + EPS,
          },
          injectedBuffs: levelBuff('CRIT_RATE', crDelta * stacks, 'self', 'Argenti Talent CRIT Rate'),
        }
      },

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (lv.major(2)) party.gainEnergy(me, B2_ENERGY * battle.enemies.ids.length)
        if (e >= 4) addStacks(E4_START_STACKS)
        if (techniques) party.gainEnergy(me, TECHNIQUE_ENERGY)
      },
    }
  },
}
