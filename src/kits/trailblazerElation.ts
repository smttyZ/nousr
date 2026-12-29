import type { Battle, HitPart, Member } from '../battle/battle'
import { PARTICIPANT_IDS } from '../battle/elation'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { InjectedBuff } from '../kernel/types'
import type { Kit, KitInstance } from './kit'

/**
 * Trailblazer (Elation; 8009, and 8010, which is the same kit), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 8009`),
 * the ability script (`ability-script.mjs 8009`) and Fribbels' `TrailblazerElation.ts`. Elation, Lightning, 160 energy. Punchline, Aha,
 * Certified Banger and Elation Skills are `battle.elation`'s. All damage is priced by Fribbels.
 *
 * Numbers (Lv6 / Lv10 -> the eidolon level): Basic 100% -> 110% (E5). Skill 60% ATK on all enemies -> 66% (E3), +20 Certified Banger
 * (CB). Talent Elation DMG 30% -> 33% (E3). Ultimate CRIT DMG 50% -> 54% (E5). Elation Skill 8 x 20% on random enemies, then 60% split
 * evenly (21% / 63% at E3, 22% / 66% at E5). Energy: Basic +20, Skill +30 (-1 SP), Ultimate costs 160 and gives +5, Elation Skill +5.
 * Toughness: Basic 30, Skill 60 on all, Elation Skill 60 on all from the split hit only (the text's 0/60/0; the bounces read the
 * single-target stance value, which is 0).
 *
 * - Talent: after using an attack (Basic, Skill, Elation Skill), +10 fixed energy and +3 Punchline. With CB, the Skill also deals
 *   Elation DMG to all enemies, counted with the HIGHEST CB among allies (the CB held before the Skill's own +20, as the script orders
 *   it: E1 count, trace B3's +2, ATK hit, Elation hit, +20 CB).
 * - Ultimate, in the script's order: +5 Punchline; the target's CRIT DMG up for 3 of its turns; E2's Elation for 2; then, for a target
 *   with an Elation Skill, +10 CB (plus E1's bonus), otherwise its action advances by 50%. Then +1 SP (trace B2) and +5 energy. The
 *   target's Elation Skill (20 fixed Punchline, `elation.useElationSkill`) is an inserted action in the script, so it comes after the
 *   Ultimate has resolved: "after using Ultimate" effects (her light cone) are up for it.
 * - Trace B1 (ATK to Elation) is Fribbels' `atkToElation`; B2's 15% CRIT Rate is applied by Fribbels with no switch, so a locked B2
 *   injects -15%. B3: after any ally (herself included) uses an Elation Skill, the next Skill gains 2 more CB; it does not stack.
 * - E1: each Skill adds a stack (3 at most); the next Ultimate on a target with an Elation Skill gives 2 CB more per stack and uses them.
 *   The script keeps the stacks when the Ultimate goes to a target without one (that target gains no CB).
 * - E4: her Elation Skill raises every enemy's DMG taken by 10% for 2 of their turns, before its damage. E6: her Elation Skill gives
 *   her +100% CRIT DMG for 3 turns, before its damage.
 * - Innate Trace "Plot Armor": while the path is ascended the CRIT DMG buff reaches all allies (Fribbels adds the extra 20% / 30%).
 *
 * The CRIT DMG, Elation and DMG-taken buffs are kernel switches, on only while the modifier is there.
 *
 * IN-GAME CHECK: the CRIT DMG, E2, E4 and E6 durations are counted at the end of the holder's turns (the script's generic modifiers
 * name no moment). IN-GAME CHECK: E1 stacks kept after an Ultimate on a target with no Elation Skill. IN-GAME CHECK: the Skill's
 * Elation hit uses the CB from before the Skill's own +20.
 *
 * NOT MODELLED
 * - The Technique (+30% or +20% Elation to all allies for 3 turns, drawn at random: the game data holds no odds, so no expected value).
 * - Plot Armor's part against Aeon * Aha (her own extra Elation Skill before Aha's, and Aha's True DMG from it): Aha has no kit. An
 *   Ultimate on Aha while the path is ascended refuses.
 * - Dispelling Crowd Control (allies are never controlled). The Elation Skill moving to a newly entering enemy (enemies never die).
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ELATION_ENERGY = 5
const TALENT_ENERGY = 10
const TALENT_PUNCHLINE = 3

const SKILL_BANGER = 20
const ULT_PUNCHLINE = 5
const ULT_BANGER = 10
const ULT_INSTANT_PUNCHLINE = 20
const ULT_ADVANCE = 0.5
const ULT_TURNS = 3
const B2_CRIT_RATE = 0.15
const B3_BANGER = 2
const E1_BANGER_PER_STACK = 2
const E1_MAX_STACKS = 3
const E2_TURNS = 2
const E4_TURNS = 2
const E6_TURNS = 3
const BOUNCES = 8
const AHA_CHARACTER = '1511'

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ELATION = 60

const EPS = 1e-9

export const TRAILBLAZER_ULT_CD = 'trailblazerElation.ult_crit_dmg'
export const TRAILBLAZER_E2 = 'trailblazerElation.e2_elation'
export const TRAILBLAZER_E4 = 'trailblazerElation.e4_vulnerability'
export const TRAILBLAZER_E6 = 'trailblazerElation.e6_crit_dmg'

/** Ability multiples by eidolon (E3: Skill, Talent, Elation Skill; E5: Ultimate, Basic ATK, Elation Skill). */
export function trailblazerElationScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  const elationLevels = (l3 ? 1 : 0) + (l5 ? 1 : 0)
  return {
    basic: l5 ? 1.1 : 1.0,
    skill: l3 ? 0.66 : 0.6,
    talent: l3 ? 0.33 : 0.3,
    elationBounce: [0.2, 0.21, 0.22][elationLevels]!,
    elationSplit: [0.6, 0.63, 0.66][elationLevels]!,
  }
}

/** The kit under one of the two character ids; their ability ids differ (800901 / 801001), their numbers do not. */
function trailblazerElation(characterId: '8009' | '8010'): Kit {
  const skillId = (n: string) => `${characterId}${n}`
  return {
    characterId,
    path: 'Elation',
    element: 'Lightning',
    maxEnergy: MAX_ENERGY,
    abilityVersions: [0],
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party, elation } = battle
      const me = self.key
      const e = self.eidolon
      const modifiers = timeline.modifiers
      const lv = levelsOf(self)
      const base = trailblazerElationScalings(e)
      const elationRatio = (param: number) => lv.ratio('elation', skillId('20'), param)
      const s = {
        basic: base.basic * lv.ratio('basic', skillId('01'), 0),
        skill: base.skill * lv.ratio('skill', skillId('02'), 0),
        talent: base.talent * lv.ratio('talent', skillId('04'), 2),
        elationBounce: base.elationBounce * elationRatio(1),
        elationSplit: base.elationSplit * elationRatio(2),
      }
      const ultCdDelta = lv.delta('ult', skillId('03'), 0)

      let e1Stacks = 0
      /** Trace B3: the next Skill gains 2 more Certified Banger. */
      let b3Ready = false

      const banger = () => elation.certifiedBanger(me)
      const highestBanger = () => Math.max(...elation.members().map((unit) => elation.certifiedBanger(unit)), 0)

      // ---------------------------------------------------------------- Talent and trace B3

      timeline.bus.on('actionUsed', (action) => {
        if (action.actor !== me || action.enemiesHit.length === 0) return
        party.gainEnergy(me, TALENT_ENERGY, { fixed: true })
        elation.gainPunchline(TALENT_PUNCHLINE, me)
      })
      timeline.bus.on('actionUsed', (action) => {
        if (lv.major(3) && action.kind === 'elationSkill' && battle.isCharacter(action.actor)) b3Ready = true
      })

      // ---------------------------------------------------------------- actions

      const basic = () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
      }

      const skill = () => {
        battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY)
        if (e >= 1) e1Stacks = Math.min(E1_MAX_STACKS, e1Stacks + 1)
        if (b3Ready) {
          b3Ready = false
          elation.gainCertifiedBanger(me, B3_BANGER)
        }
        // Fribbels' hit 1 is the Talent's Elation DMG, which it has only with Certified Banger.
        const parts: HitPart[] = [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }]
        if (banger() > 0) parts.push({ shape: 'aoe', scaling: s.talent, hit: 1 })
        battle.attack({ attacker: me, ability: 'SKILL', parts })
        elation.gainCertifiedBanger(me, SKILL_BANGER)
      }

      const ultimate = (target: string) => {
        const skilled = battle.member(target).instance.elationSkill !== undefined
        const ascended = elation.ascension !== undefined
        if (ascended && battle.member(target).kernel.unit.characterId === AHA_CHARACTER) {
          throw new Error(`${me}'s Ultimate on Aeon * Aha while the path is ascended (Plot Armor) is not modelled`)
        }
        const giveCritDmg = (ally: UnitId) =>
          modifiers.apply({ id: TRAILBLAZER_ULT_CD, target: ally, source: me, duration: { turns: ULT_TURNS, tick: 'turnEnd' } })

        battle.performAction(me, 'ultimate', 'ultimate', () => {
          party.setEnergy(me, 0)
          elation.gainPunchline(ULT_PUNCHLINE, me)
          giveCritDmg(target)
          if (e >= 2) modifiers.apply({ id: TRAILBLAZER_E2, target, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
          if (skilled) {
            elation.gainCertifiedBanger(target, ULT_BANGER + e1Stacks * E1_BANGER_PER_STACK)
            e1Stacks = 0
          } else {
            timeline.advance(target, ULT_ADVANCE)
          }
          if (lv.major(2)) battle.gainSkillPoints(1)
          party.gainEnergy(me, ULT_ENERGY)
        })
        // Plot Armor's "applies to all allies". Given outside the Ultimate's own action, so that equipment still reads it as used on one
        // ally (her light cone).
        if (ascended) {
          for (const member of battle.members) {
            if (member.key !== target && !party.get(member.key).downed) giveCritDmg(member.key)
          }
        }
        if (skilled) elation.useElationSkill(target, ULT_INSTANT_PUNCHLINE)
      }

      const elationSkill = () =>
        battle.performAction(me, 'elation_skill', 'elationSkill', () => {
          party.gainEnergy(me, ELATION_ENERGY)
          if (e >= 6) modifiers.apply({ id: TRAILBLAZER_E6, target: me, source: me, duration: { turns: E6_TURNS, tick: 'turnEnd' } })
          if (e >= 4) {
            for (const enemy of battle.enemies.ids) {
              battle.applyDebuff({ id: TRAILBLAZER_E4, target: enemy, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
            }
          }
          battle.attack({
            attacker: me,
            ability: 'ELATION_SKILL',
            parts: [
              { shape: 'bounce', scaling: s.elationBounce, hits: BOUNCES, hit: 0 },
              { shape: 'aoe', scaling: s.elationSplit / battle.enemies.ids.length, hit: 0, toughness: TOUGHNESS_ELATION },
            ],
          })
        })

      // ---------------------------------------------------------------- kernel state

      const critDmgOn = (unit: UnitId) => modifiers.has(unit, TRAILBLAZER_ULT_CD)
      /** The Ultimate's and E2's buffs on `unit`, and E4 on `enemy`: the same switches for Trailblazer and for a teammate. */
      const shared = (unit: UnitId, enemy: UnitId) => ({
        ultCdBuff: critDmgOn(unit),
        e2UltElation: modifiers.has(unit, TRAILBLAZER_E2),
        e4Vulnerability: modifiers.has(enemy, TRAILBLAZER_E4),
      })
      const critDmgLevel = (unit: UnitId): InjectedBuff[] =>
        critDmgOn(unit) ? levelBuff('CRIT_DMG', ultCdDelta, 'team', 'Trailblazer Ultimate CRIT DMG') : []

      return {
        actions: {
          basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(me, 'basic', 'basic', basic) },
          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 1 - EPS,
            use: () => battle.performAction(me, 'skill', 'skill', skill),
          },
          ultimate: {
            kind: 'ultimate',
            canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
            use: (target) => {
              if (target === undefined) throw new PolicyError(`${me}'s Ultimate needs a target: an ally (the policy rule's "target")`)
              if (!battle.isCharacter(target)) throw new PolicyError(`${me}'s Ultimate target "${target}" is not an ally character`)
              if (party.get(target).downed) throw new PolicyError(`${me}'s Ultimate target "${target}" is downed`)
              ultimate(target)
            },
          },
        },

        elationSkill: { order: PARTICIPANT_IDS[characterId]!, use: elationSkill },

        quantities: {
          certified_banger: banger,
          e1_stacks: () => e1Stacks,
          b3_ready: () => b3Ready,
        },

        attackerState: (enemy) => ({
          injectedBuffs: [
            ...critDmgLevel(me),
            ...(lv.major(2)
              ? []
              : [{ stat: 'CRIT_RATE' as const, value: -B2_CRIT_RATE, target: 'self' as const, label: 'Trailblazer trace B2 locked' }]),
          ],
          characterConditionals: {
            ...shared(me, enemy),
            punchlineStacks: elation.accounted ?? 0,
            certifiedBanger: banger() > 0,
            // Only the Skill's Elation hit reads it, and that one takes the highest among allies.
            certifiedBangerStacks: highestBanger(),
            atkToElation: lv.major(1),
            e6CritDmg: modifiers.has(me, TRAILBLAZER_E6),
          },
        }),

        teammateState: (attacker, enemy) => ({
          injectedBuffs: critDmgLevel(attacker.key),
          characterConditionals: shared(attacker.key, enemy),
        }),
      }
    },
  }
}

export const TrailblazerElation: Kit = trailblazerElation('8009')
/** The same kit under the other id (8010). */
export const TrailblazerElationStelle: Kit = trailblazerElation('8010')
