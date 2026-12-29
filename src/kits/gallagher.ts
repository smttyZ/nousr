import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Gallagher (1301), Abundance, Fire, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1301`) and his ability script
 * (`ability-script.mjs 1301`). Fribbels (`Gallagher.ts`) prices the hits and heals. Ability levels are the eidolon's (E3: Skill and
 * Basic ATK up; E5: Ultimate and Talent up).
 *
 * - Basic ATK: 100% (110%) ATK, one enemy, toughness 30 (two hits 50/50), +20 energy, +1 Skill Point.
 * - Nectar Blitz (the next Basic ATK after the Ultimate): 250% (275%) ATK, toughness 90 (hits 25/15/60), +20 energy, +1 SP, and
 *   the target's ATK -15% (16%) for 2 turns. The enhancement leaves after the attack (script `OnAfterSkillUse`).
 * - Skill: -1 SP, +30 energy, heals one ally for 1600 (1768). E2: also Effect RES +30% on it for 2 turns.
 * - Ultimate (110, then +5): "Besotted" on all enemies (2 turns, E4: 3), THEN 150% (165%) ATK to all (toughness 60; script order),
 *   and the next Basic ATK is Nectar Blitz. B2: he advances 100%.
 * - Talent: Besotted enemies take 12% (13.2%) more Break DMG (Super Break included). When an ally attacks a Besotted enemy it is
 *   healed for 640 (707.2), once for each Besotted enemy the attack hit (script `OnAfterBeingAttacked`, on each enemy), at the
 *   chance the attack hit it. B3: with Nectar Blitz the heal goes to every ally instead.
 * - B1: Outgoing Healing +50% of Break Effect, at most 75% (Fribbels).
 * - E1: +20 energy at the start of battle, Effect RES +50% (Fribbels). E6: Break Effect and Weakness Break Efficiency +20%
 *   (Fribbels).
 * - Technique: Besotted on all enemies for 2 turns (E4 lengthens only the Ultimate's). Its attack is technique damage, which stays
 *   out (as for other kits).
 *
 * IN-GAME CHECK:
 * - An Ultimate used during his own turn: the 100% advance is read as lost (before or after his action in that turn).
 * - Summon attacks (Lightning-Lord, Fuyuan) are read as healing nobody (a battle event has no HP and is not an "ally").
 * - Whether an extra hit or a follow-up with no attack of its own counts as "attacked": only actions that hit an enemy heal here,
 *   and `trigger` actions (field effects) do not.
 * - Besotted's turns count at the end of the enemy's turns.
 *
 * NOT MODELLED: Nectar Blitz's ATK reduction on enemy attacks (the debuff is applied, but enemy damage does not shrink), the
 * E2 dispel (allies carry no debuffs), the Technique's attack and its toughness.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const E1_ENERGY = 20

const BESOTTED_TURNS = 2
const E4_TURNS = 1
const ATK_DOWN_TURNS = 2
const E2_TURNS = 2
const ADVANCE = 1

const TOUGHNESS_BASIC = 30
const TOUGHNESS_NECTAR = 90
const TOUGHNESS_ULT = 60
const BASIC_HITS = [0.5, 0.5]
const NECTAR_HITS = [0.25, 0.15, 0.6]

export const BESOTTED = 'gallagher.besotted'
export const ATK_DOWN = 'gallagher.nectar_atk_down'
export const NECTAR = 'gallagher.nectar_blitz'
export const E2_BUFF = 'gallagher.e2_effect_res'

/** Ability numbers by eidolon (in-game Lv6/7 and Lv10/12 lines). */
export function gallagherScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1,
    nectar: e3 ? 2.75 : 2.5,
    ult: e5 ? 1.65 : 1.5,
    besotted: e5 ? 0.132 : 0.12,
  }
}

export const Gallagher: Kit = {
  characterId: '1301',
  path: 'Abundance',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of him: only the original kit (K13).
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = gallagherScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '130101', 0),
      nectar: base.nectar * lv.ratio('basic', '130108', 0),
      ult: base.ult * lv.ratio('ult', '130103', 0),
    }
    // Fribbels applies the Besotted Break DMG and the heals at the maximum level (K15a).
    const besottedDelta = lv.delta('talent', '130104', 0)
    const skillHealRatio = lv.ratio('skill', '130102', 0)
    const talentHealRatio = lv.ratio('talent', '130104', 1)

    const standing = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    const allies = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter(standing)
    const enhanced = () => modifiers.has(me, NECTAR)

    const besottedAll = (turns: number) => {
      for (const enemy of enemies.ids) battle.applyDebuff({ id: BESOTTED, target: enemy, source: me, duration: { turns, tick: 'turnEnd' } })
    }

    // ---------------------------------------------------------------- Talent: heals on attacking a Besotted enemy

    /** Nectar Blitz in progress, so the action is read as one after its enhancement has left. */
    let nectarAction = false

    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      const nectar = nectarAction && action.actor === me && action.action === 'basic'
      if (nectar) nectarAction = false
      if (action.kind === 'trigger' || action.summon !== undefined || !battle.isAlly(action.actor)) return
      // The expected number of Besotted enemies the action hit.
      let times = 0
      for (const enemy of action.enemiesHit) times += (action.hitChance[enemy] ?? 0) * battle.presence(enemy, BESOTTED)
      if (!(times > 0)) return
      const all = nectar && lv.major(3)
      if (!all && !standing(action.actor)) return
      const amount = battle.healAmount(me, 'TALENT_HEAL') * talentHealRatio * times
      for (const unit of all ? allies() : [action.actor]) party.heal(unit, amount, me)
    })

    // ---------------------------------------------------------------- the kernel

    const besottedState = (enemy: UnitId): InjectedBuff[] =>
      battle.presence(enemy, BESOTTED) > 0 ? levelBuff('VULNERABILITY', besottedDelta, 'team', 'Gallagher Besotted', { damageType: 'BREAK' }) : []

    const basic = () => {
      const nectar = enhanced()
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{
            shape: 'single',
            scaling: nectar ? s.nectar : s.basic,
            hit: 0,
            toughness: nectar ? TOUGHNESS_NECTAR : TOUGHNESS_BASIC,
            toughnessHits: nectar ? NECTAR_HITS : BASIC_HITS,
          }],
        })
        if (nectar) {
          battle.applyDebuff({ id: ATK_DOWN, target: battle.primary, source: me, duration: { turns: ATK_DOWN_TURNS, tick: 'turnEnd' } })
          modifiers.remove(me, NECTAR)
          nectarAction = true
        }
      })
    }

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            if (target === undefined || !standing(target)) throw new PolicyError(`Gallagher ${me}: his Skill heals one ally, so the rule needs a standing "target"`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              if (e >= 2) modifiers.apply({ id: E2_BUFF, target, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
              party.heal(target, battle.healAmount(me, 'SKILL_HEAL') * skillHealRatio, me)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, Math.max(0, party.get(me).energy - MAX_ENERGY))
              besottedAll(BESOTTED_TURNS + (e >= 4 ? E4_TURNS : 0))
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              modifiers.apply({ id: NECTAR, target: me, source: me })
              // Its gauge is already refilled for a turn in progress: an advance then would give a second turn.
              if (lv.major(2) && timeline.activeTurn?.unit !== me) timeline.advance(me, ADVANCE)
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        enhanced: () => enhanced(),
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          basicEnhanced: enhanced(),
          breakEffectToOhbBoost: lv.major(1),
          e1ResBuff: e >= 1,
          e2ResBuff: e >= 2 && modifiers.has(me, E2_BUFF),
          e6BeBuff: e >= 6,
          targetBesotted: battle.presence(enemy, BESOTTED) > 0,
        },
        injectedBuffs: besottedState(enemy),
      }),

      teammateState: (attacker: Member, enemy: UnitId) => ({
        characterConditionals: {
          targetBesotted: battle.presence(enemy, BESOTTED) > 0,
          e2ResBuff: e >= 2 && modifiers.has(attacker.key, E2_BUFF),
        },
        injectedBuffs: besottedState(enemy),
      }),

      onBattleStart: ({ techniques }) => {
        if (e >= 1) party.gainEnergy(me, E1_ENERGY)
        if (techniques) besottedAll(BESOTTED_TURNS)
      },
    }
  },
}
