import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Huohuo (1217), Abundance, Wind, ability_version 1 (Nova Flare), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1217 --version 1`) and her ability script (`ability-script.mjs 1217 --version 1`). Fribbels
 * (`HuohuoB1.ts`) prices the Basic ATK, the buffs and, with a correction, the heals. Ability levels are the eidolon's (E3: Ultimate
 * and Talent up; E5: Skill and Basic ATK up). Her damage and heals scale on her Max HP.
 *
 * - Basic ATK: 50% (55%) Max HP, one enemy, toughness 30 (hits 20/20/20/40), +20 energy, +1 Skill Point.
 * - Skill: -1 SP, +30 energy. Heals the named ally for 24% (25.6%) Max HP + 640 (712) and the allies next to it for 19.2% (20.48%)
 *   + 512 (569.6). "Next to" is read from the party line (`Combatant.position`), memosprites included, as for blast attacks.
 * - Ultimate (140, then +5): every teammate (not her) regains 20% (21%) of its Max Energy (a fixed amount, not scaled by its
 *   Energy Regeneration Rate: script `FixedAddMaxSPRatio`) and has ATK +40% (43.2%) for 2 turns; B2: +24% more for a teammate
 *   with 160 or more Max Energy (Fribbels).
 * - Talent "Divine Provision": gained after her Skill or Ultimate (script `OnAfterSkillUse`: that Skill's own heal is priced
 *   without it), 3 turns, counted down at the start of her turns after that turn's heal (script `ModifierPhase1End`). While she
 *   holds it, at the start of an ally's turn and when an ally uses its Ultimate (before the Ultimate resolves, `OnBeforeSkillUse`;
 *   her own too) it heals, in this order (script `Passive_HealHP`): that ally; the ally with the lowest HP percentage (which can be
 *   the same one again); then every ally at 50% HP or less. Each heal is 4.5% (4.8%) Max HP + 120 (133.5). B3: +1 energy for EACH
 *   of those heals (the script gains it inside every heal block), scaled by Energy Regeneration Rate. The "6 times" counts the
 *   dispel only, not the heals.
 * - B1: at the start of battle +30 energy and Divine Provision for 2 turns (E1 lengthens only the Talent's: script).
 * - E1: the Talent's lasts 4 turns; while she holds it her Outgoing Healing is +20% (Fribbels) and every ally's SPD +12%
 *   (timeline, and Fribbels for the stat).
 * - E2: while she holds it, a killing blow on a character (herself included, not a memosprite: script `RemoveServant`) leaves it
 *   at 50% of its Max HP and costs 1 turn of Divine Provision; twice a battle. Not a heal of hers (script: healed by itself).
 * - E4: a Skill or Talent heal gets up to +80% Outgoing Healing, linear in the target's missing HP (script `DealHeal`).
 * - E6: any heal of hers (a light cone's included) gives the target DMG +50% for 2 turns (Fribbels).
 * - Technique: ATK -25% on all enemies for 2 turns (a debuff).
 *
 * Heals. Fribbels' B1 file has 21% + 560 for the Skill heal (the unbuffed value; the text has 24% + 640) and swaps the eidolons
 * that raise the two heals (Skill heal at E3, Talent heal at E5; the text: E5 and E3). So the kit takes from the kernel only its
 * multiplier (Outgoing Healing and heal boosts: kernel amount / Fribbels' own base) and applies it to the text's base.
 *
 * IN-GAME CHECK:
 * - Whether an extra turn counts as "the start of an ally target's turn" (read as yes, as the engine ticks durations on them).
 * - Ties for the lowest HP percentage (everyone full): read as the leftmost. It decides who gets E6's buff and light cone buffs.
 * - Whether "allies next to the target" counts memosprites as neighbours.
 * - Whether E6's and the Ultimate's buffs given at the start of the holder's own turn count down at the end of that turn (read
 *   as no, the engine's convention).
 *
 * NOT MODELLED: the dispels (allies carry no debuffs) and so their count of 6; the Crowd Control resistance of B2; the Technique's
 * ATK reduction on enemy attacks (the debuff is applied, but enemy damage does not shrink) and its overworld part; E6's buff on a
 * memosprite that is healed (a memosprite's damage is priced with its owner's buffs).
 */

const MAX_ENERGY = 140
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const B1_ENERGY = 30
const B1_TURNS = 2
const B2_ATK = 0.24
const B2_MIN_ENERGY = 160
const B3_ENERGY = 1
const DIVINE_TURNS = 3
const E1_TURNS = 1
const E1_SPD = 0.12
const E2_CHARGES = 2
const E2_HP = 0.5
const E4_MAX = 0.8
const E6_TURNS = 2
const ULT_TURNS = 2
const LOW_HP = 0.5
const TECHNIQUE_TURNS = 2

const TOUGHNESS_BASIC = 30
const BASIC_HITS = [0.2, 0.2, 0.2, 0.4]

/** Whether the Talent answers an extra turn's start (IN-GAME CHECK above). */
export const DIVINE_ON_EXTRA_TURNS = true

const EPSILON = 1e-9

export const ULT_ATK = 'huohuo.ultimate_atk'
export const E1_SPD_BUFF = 'huohuo.e1_spd'
export const E6_DMG = 'huohuo.e6_dmg'
export const ATK_DOWN = 'huohuo.horror_struck'

/** Ability numbers by eidolon (in-game Lv6/7 and Lv10/12 lines). Heals are a share of her Max HP plus a flat amount. */
export function huohuoScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e5 ? 0.55 : 0.5,
    skill: e5 ? { pct: 0.256, flat: 712 } : { pct: 0.24, flat: 640 },
    adjacent: e5 ? { pct: 0.2048, flat: 569.6 } : { pct: 0.192, flat: 512 },
    talent: e3 ? { pct: 0.048, flat: 133.5 } : { pct: 0.045, flat: 120 },
    ultEnergy: e3 ? 0.21 : 0.2,
  }
}

/** The base of the heal hits `HuohuoB1.ts` prices, only to read the kernel's multiplier off them (see the header). */
export function fribbelsHealBase(eidolon: number) {
  return {
    SKILL_HEAL: eidolon >= 3 ? { pct: 0.224, flat: 623 } : { pct: 0.21, flat: 560 },
    TALENT_HEAL: eidolon >= 5 ? { pct: 0.048, flat: 133.5 } : { pct: 0.045, flat: 120 },
  }
}

export const Huohuo: Kit = {
  characterId: '1217',
  path: 'Abundance',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [1],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = huohuoScalings(e)
    const fribbels = fribbelsHealBase(e)
    const skillParam = (param: number, max: number) => max * lv.ratio('skill', '1121702', param)
    const talentParam = (param: number, max: number) => max * lv.ratio('talent', '1121704', param)
    const s = {
      basic: base.basic * lv.ratio('basic', '1121701', 0),
      skill: { pct: skillParam(0, base.skill.pct), flat: skillParam(1, base.skill.flat) },
      adjacent: { pct: skillParam(2, base.adjacent.pct), flat: skillParam(3, base.adjacent.flat) },
      talent: { pct: talentParam(2, base.talent.pct), flat: talentParam(4, base.talent.flat) },
      ultEnergy: base.ultEnergy * lv.ratio('ult', '1121703', 0),
    }
    // Fribbels applies the Ultimate's ATK at the maximum level (K15a).
    const atkDelta = lv.delta('ult', '1121703', 1)

    /** Turns of Divine Provision left; 0 when she does not have it. */
    let divine = 0
    let revives = E2_CHARGES

    const standing = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    const present = (unit: UnitId) => standing(unit) && !party.isDeparted(unit)
    /** Every ally on the field, left to right. */
    const allies = (): UnitId[] => party.alive().filter((u) => battle.isAlly(u) && !party.isDeparted(u))
    const hpShare = (unit: UnitId) => party.get(unit).hp / party.get(unit).maxHp
    const lowest = (): UnitId | undefined => {
      let found: UnitId | undefined
      for (const unit of allies()) if (found === undefined || hpShare(unit) < hpShare(found) - EPSILON) found = unit
      return found
    }

    // ---------------------------------------------------------------- heals

    /** One heal of hers: the text's base on her live Max HP, times the kernel's multiplier for that kind of heal, E4 added to it. */
    const heal = (target: UnitId, ability: 'SKILL_HEAL' | 'TALENT_HEAL', part: { pct: number, flat: number }) => {
      if (!present(target)) return
      const hp = battle.combatStats(me).HP
      const from = fribbels[ability]
      const multiplier = battle.healAmount(me, ability) / (from.pct * hp + from.flat)
      const bonus = e >= 4 ? E4_MAX * Math.max(0, 1 - hpShare(target)) : 0
      party.heal(target, (part.pct * hp + part.flat) * (multiplier + bonus), me)
    }

    /** The Talent's heals for one trigger on `target`. */
    const provision = (target: UnitId) => {
      if (divine <= 0 || !standing(me)) return
      const one = (unit: UnitId) => {
        if (lv.major(3)) party.gainEnergy(me, B3_ENERGY)
        heal(unit, 'TALENT_HEAL', s.talent)
      }
      if (present(target)) one(target)
      const worst = lowest()
      if (worst !== undefined) one(worst)
      for (const unit of allies()) if (hpShare(unit) <= LOW_HP + EPSILON) one(unit)
    }

    // ---------------------------------------------------------------- Divine Provision

    const speed = (unit: UnitId) => {
      if (e >= 1 && timeline.has(unit) && battle.isAlly(unit)) modifiers.apply({ id: E1_SPD_BUFF, target: unit, source: me, spdPct: E1_SPD })
    }
    const gainDivine = (turns: number) => {
      if (!standing(me)) return
      divine = turns
      for (const unit of allies()) speed(unit)
    }
    const loseDivine = () => {
      divine = 0
      for (const unit of timeline.units()) modifiers.remove(unit, E1_SPD_BUFF)
    }
    const countDown = () => {
      if (divine <= 0) return
      if (divine <= 1) loseDivine()
      else divine -= 1
    }
    const talentTurns = DIVINE_TURNS + (e >= 1 ? E1_TURNS : 0)

    timeline.bus.on('turnStart', (turn) => {
      if (!battle.isAlly(turn.unit) || (turn.extra && !DIVINE_ON_EXTRA_TURNS)) return
      provision(turn.unit)
      if (turn.unit === me) countDown()
    })
    // Another ally's Ultimate. Her own is answered inside it, after its energy is spent.
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (kind === 'ultimate' && actor !== me && battle.isAlly(actor)) provision(actor)
    })
    timeline.bus.on('memospriteAdded', ({ unit }) => {
      if (divine > 0) speed(unit)
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) loseDivine()
    })

    if (e >= 2) {
      party.addKnockdownGuard('huohuo.e2', ({ unit }) => {
        if (divine <= 0 || revives <= 0 || !standing(me) || !battle.isCharacter(unit)) return undefined
        revives -= 1
        countDown()
        return E2_HP * party.get(unit).maxHp
      })
    }
    if (e >= 6) {
      timeline.bus.on('healed', ({ unit, source }) => {
        if (source === me) modifiers.apply({ id: E6_DMG, target: unit, source: me, duration: { turns: E6_TURNS, tick: 'turnEnd' } })
      })
    }

    // ---------------------------------------------------------------- the kernel

    const atkLevel = (member: Member): InjectedBuff[] => {
      if (!modifiers.has(member.key, ULT_ATK)) return []
      const out = levelBuff('ATK_PERCENT', atkDelta, 'team', 'Huohuo Ultimate ATK', {})
      // Fribbels adds B2's ATK whether or not the trace is unlocked.
      if (!lv.major(2) && member.kit.maxEnergy >= B2_MIN_ENERGY) out.push({ stat: 'ATK_PERCENT', value: -B2_ATK, target: 'team', label: 'Huohuo B2 locked' })
      return out
    }
    const buffs = (unit: UnitId) => ({ skillBuff: divine > 0, e6DmgBuff: modifiers.has(unit, E6_DMG) })

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_HITS }] })
      })

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            if (target === undefined || !present(target)) throw new PolicyError(`Huohuo ${me}: her Skill heals one ally and its neighbours, so the rule needs a standing "target"`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              const line = allies()
              const i = line.indexOf(target)
              heal(target, 'SKILL_HEAL', s.skill)
              for (const unit of [line[i - 1], line[i + 1]]) if (unit !== undefined) heal(unit, 'SKILL_HEAL', s.adjacent)
              gainDivine(talentTurns)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, Math.max(0, party.get(me).energy - MAX_ENERGY))
              provision(me)
              for (const { key, kit } of battle.members) {
                if (key === me || !standing(key)) continue
                party.gainEnergy(key, s.ultEnergy * kit.maxEnergy, { fixed: true })
                modifiers.apply({ id: ULT_ATK, target: key, source: me, duration: { turns: ULT_TURNS, tick: 'turnEnd' } })
              }
              party.gainEnergy(me, ULT_ENERGY)
              gainDivine(talentTurns)
            }),
        },
      },

      quantities: {
        divine: () => divine,
        revives: () => (e >= 2 ? revives : 0),
      },

      // The Ultimate's ATK is for teammates only, and Fribbels would give it to her too.
      attackerState: () => ({ characterConditionals: { ...buffs(me), ultBuff: false } }),

      teammateState: (attacker: Member) => ({
        characterConditionals: { ...buffs(attacker.key), ultBuff: modifiers.has(attacker.key, ULT_ATK) },
        injectedBuffs: atkLevel(attacker),
      }),

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) {
          party.gainEnergy(me, B1_ENERGY)
          gainDivine(B1_TURNS)
        }
        if (techniques) {
          for (const enemy of enemies.ids) battle.applyDebuff({ id: ATK_DOWN, target: enemy, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
        }
      },
    }
  },
}
