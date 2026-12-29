import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import { EXTRA_ABILITY, type ExtraHit } from '../kernel/types'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Cerydra (1412), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1412`), the ability script
 * (`ability-script.mjs 1412`) and Fribbels' `conditionals/character/1400/Cerydra.ts`. Harmony, Wind, 130 energy.
 *
 * - Basic ATK (King's Castling): +20 energy, +1 Skill Point, 100% ATK Wind to one enemy (110% at E3), toughness 30.
 * - Skill (Pawn's Promotion): +30 energy, -1 Skill Point, aimed at one ally character (herself allowed): Military Merit and
 *   1 Charge. Charge is capped at 8. At 6 the holder's Merit becomes Peerage.
 * - Ultimate (Scholar's Mate): costs 130, +5 energy, +2 Charge, 240% ATK Wind to all enemies (259.2% at E5), toughness 60.
 *   With no holder, Military Merit goes to the first character in the team first. Resets the Talent's 20 triggers.
 * - Talent (Ave Imperator): the holder gets ATK equal to 24% of Cerydra's (25.2% at E5). The holder's Basic ATK or Skill
 *   gives 1 Charge (not during Coup de Main). Moving Merit to another character resets Charge to 0.
 * - Peerage: the holder's Skill DMG has CRIT DMG +72% and RES PEN +10% (79.2%, 10.4% at E3). Using a Skill on enemies
 *   triggers Coup de Main: the Skill is used twice, the second time free of Skill Points (`Battle.repeatAction`), both with Peerage,
 *   and no Charge is gained. Then 6 Charge is consumed and Peerage goes back to Military Merit.
 * - Additional DMG: after the holder's attack Cerydra deals 60% of her ATK (66% at E5, +300% at E6) to 1 random enemy it hit,
 *   20 times per Ultimate. The copied Skill's attack uses one too.
 * - Traces: B1 ATK above 2000 gives CRIT DMG (Fribbels `atkToCd`); B2 CRIT Rate +100% (`crBuff`), and the holder's Ultimate
 *   gives 1 Charge once per battle while Charge is below 8; B3 her Skill gives her and the holder SPD +20 for 3 turns, and
 *   the holder's Basic ATK or Skill gives her 5 energy.
 * - E1: holder ignores 16% DEF, 20% more on Skill DMG with Peerage; her Skill gives the target 2 energy (a fixed amount,
 *   `FixedAddValue` in the script). E2: holder +40% DMG; Cerydra +160% while a teammate holds Merit. E4: Ultimate +240%.
 *   E6: holder RES PEN +20% (Cerydra too while a teammate holds it); the Talent's Additional DMG multiple +300%.
 * - Technique: the first character in the team gets Military Merit, and at battle start she uses her Skill on them for free.
 *
 * Readings taken from the script:
 * - Charge reaching 6 upgrades to Peerage after the action in progress (`TurnInsertAbility ... InsertRank01`), so a Skill
 *   that brings the sixth Charge does not itself get Peerage. This kit therefore counts the holder's Basic ATK / Skill
 *   Charge when the action ends.
 * - The Talent ATK and B1 use her ATK without converted buffs (`Attack - AttackConvert`). The kit reads her ATK from the
 *   kernel, less the share of it that she gave herself. ATK that a teammate converted into hers is not separated out.
 * - SPD and Charge: the script names no countdown phase; the game's usual one is used (holder's turn end, the turn it was
 *   given in not counted).
 *
 * IN-GAME CHECK: the Technique's holder is the character in control in the overworld. The kit takes the first in the team.
 * IN-GAME CHECK: the Technique's free Skill regenerates its 30 energy and gives 1 Charge like a normal Skill.
 * IN-GAME CHECK: "Skill on enemy targets" is read as the holder's Skill action hitting or debuffing at least one enemy.
 *
 * NOT MODELLED:
 * - Coup de Main for a Skill used outside the holder's turn (nothing to repeat): `coup_de_main_skipped` counts them.
 * - Peerage dispelling Crowd Control: nothing puts Crowd Control on an ally.
 * - Her own Skill's buffs that reach only Skill DMG when she holds Merit herself: her Skill deals no damage.
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TRACE_ENERGY = 5
const E1_ENERGY = 2

export const CHARGE_CAP = 8
export const PEERAGE_CHARGE = 6
const SKILL_CHARGE = 1
const ULT_CHARGE = 2
export const ADDITIONAL_TRIGGERS = 20

const SPD_BONUS = 20
const SPD_TURNS = 3

const E1_DEF_PEN = 0.16
const E2_HOLDER_DMG = 0.4
const E4_ULT_MULTIPLE = 2.4
const E6_RES_PEN = 0.2
const E6_ADDITIONAL = 3

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ULT = 60

const ADDITIONAL: ExtraHit = { id: 'cerydra.additional', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

export const MERIT_MODIFIER = 'cerydra.military_merit'
export const PEERAGE_MODIFIER = 'cerydra.peerage'
export const SPD_MODIFIER = 'cerydra.spd'

/** Ability numbers by eidolon, from the in-game Lv10 / Lv12 lines (Basic ATK Lv6 / Lv7). */
export function cerydraScalings(eidolon: number) {
  const skillLevel12 = eidolon >= 3 // E3: Skill +2, Basic ATK +1
  const ultLevel12 = eidolon >= 5 // E5: Ultimate +2, Talent +2
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skillCd: skillLevel12 ? 0.792 : 0.72,
    skillResPen: skillLevel12 ? 0.104 : 0.1,
    ult: ultLevel12 ? 2.592 : 2.4,
    talentAtkShare: ultLevel12 ? 0.252 : 0.24,
    additional: ultLevel12 ? 0.66 : 0.6,
  }
}

export const Cerydra: Kit = {
  characterId: '1412',
  path: 'Harmony',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const scalings = cerydraScalings(e)
    const lv = levelsOf(self)
    // Fribbels applies the Peerage buffs and the Talent's share at the maximum level (K15a).
    const cdDelta = lv.delta('skill', '141202', 0)
    const resPenDelta = lv.delta('skill', '141202', 4)
    const talentShare = scalings.talentAtkShare * lv.ratio('talent', '141204', 1)

    let holder: string | undefined
    let charge = 0
    /** Her ATK without what she gave herself, as `Battle.combatStats` last gave it. */
    let atk = 0
    let triggers = ADDITIONAL_TRIGGERS
    let traceUltUsed = false
    let coupSkipped = 0
    /** Coup de Main in progress: the serial of the holder's Skill it repeats, from that Skill's end to the copy's end. */
    let coup: number | undefined
    const additional = scalings.additional * lv.ratio('talent', '141204', 2) + (e >= 6 ? E6_ADDITIONAL : 0)
    /** Set when the holder starts a Basic ATK or Skill, read when that action ends. */
    let holderAction: { kind: 'basic' | 'skill', peerage: boolean } | undefined

    const standing = (unit: string) => !party.get(unit).downed
    const peerage = () => holder !== undefined && modifiers.has(holder, PEERAGE_MODIFIER)
    const teammateHolds = () => holder !== undefined && holder !== me

    const refreshAtk = () => {
      if (holder === undefined || !standing(me)) return
      const own = holder === me ? talentShare * atk : 0
      atk = battle.combatStats(me).ATK - own
    }

    const gainCharge = (n: number) => {
      charge = Math.min(CHARGE_CAP, charge + n)
    }

    const promote = () => {
      if (holder === undefined || charge < PEERAGE_CHARGE || peerage()) return
      modifiers.apply({ id: PEERAGE_MODIFIER, target: holder, source: me })
    }

    const dropMerit = () => {
      if (holder === undefined) return
      modifiers.remove(holder, MERIT_MODIFIER)
      modifiers.remove(holder, PEERAGE_MODIFIER)
      holder = undefined
      holderAction = undefined
      coup = undefined
      charge = 0
    }

    const grant = (target: string) => {
      if (holder !== target) dropMerit()
      holder = target
      modifiers.apply({ id: MERIT_MODIFIER, target, source: me })
    }

    const useSkill = (target: string, free: boolean) =>
      battle.performAction(me, 'skill', 'skill', () => {
        if (!free) battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY)
        if (lv.major(3)) {
          for (const unit of new Set([me, target])) {
            modifiers.apply({ id: SPD_MODIFIER, target: unit, source: me, spdFlat: SPD_BONUS, duration: { turns: SPD_TURNS, tick: 'turnEnd' } })
          }
        }
        if (e >= 1) party.gainEnergy(target, E1_ENERGY, { fixed: true })
        grant(target)
        gainCharge(SKILL_CHARGE)
        promote()
        refreshAtk()
      })

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new PolicyError(`${me}'s Skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new PolicyError(`${me}'s Skill target "${target}" is not an ally character`)
      if (!standing(target)) throw new PolicyError(`${me}'s Skill target "${target}" is downed`)
      return target
    }

    /** The Talent's Additional DMG, on 1 random enemy the attack hit (script: Retarget over AttackTargetList). */
    const dealAdditional = (action: EngineEvents['actionUsed']) => {
      const total = action.enemiesHit.reduce((sum, enemy) => sum + action.hitChance[enemy]!, 0)
      const hit = battle.extraHitIndex(me, ADDITIONAL.id)
      battle.attack({
        attacker: me,
        ability: EXTRA_ABILITY,
        parts: action.enemiesHit.map((target) => {
          const chance = action.hitChance[target]! / total
          return { shape: 'single' as const, target, scaling: additional * chance, hit, additional: true, random: { hits: 1, chance, group: 'additional' } }
        }),
      })
    }

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me || unit === holder) dropMerit()
    })
    timeline.bus.on('turnStart', () => refreshAtk())

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      refreshAtk()
      if (actor !== holder || !standing(me)) return
      if (kind === 'basic' || kind === 'skill') {
        holderAction = { kind, peerage: peerage() }
        if (lv.major(3)) party.gainEnergy(me, TRACE_ENERGY)
      }
      // B2: "While Cerydra's Charge is below its maximum ... This effect can trigger once per battle."
      if (kind === 'ultimate' && lv.major(2) && !traceUltUsed && charge < CHARGE_CAP) {
        traceUltUsed = true
        gainCharge(1)
      }
    })

    timeline.bus.on('actionUsed', (action) => {
      if (holder !== undefined && action.actor === holder && standing(me)) {
        const started = holderAction
        holderAction = undefined
        const onEnemies = action.enemiesHit.length > 0 || action.debuffed.length > 0
        if (started !== undefined && started.kind === action.kind && coup === undefined) {
          if (started.kind === 'skill' && started.peerage && onEnemies) coup = action.serial
          else gainCharge(1)
        }
        if (action.kind !== 'trigger' && action.enemiesHit.length > 0 && triggers > 0) {
          triggers -= 1
          dealAdditional(action)
        }
      }
      // Charge that reached 6 upgrades once the action is over (her own Ultimate included).
      promote()
      refreshAtk()
    })

    // Coup de Main, once everything that reacts to the holder's own Skill has: the same Skill again, then the Peerage is spent. The
    // game plays the copy first; two uses of one Skill in the same state come to the same, and only its end shows whom it reached.
    timeline.bus.on(
      'actionUsed',
      (action) => {
        if (coup !== action.serial || holder === undefined) return
        if (!battle.repeatAction(holder)) coupSkipped += 1
        // The Merit can have gone with a downed holder during the copy.
        if (coup === undefined || holder === undefined) return
        coup = undefined
        charge -= PEERAGE_CHARGE
        modifiers.remove(holder, PEERAGE_MODIFIER)
        // Cyrene's Ode to Law: "After Coup de Main ends, Cerydra immediately gains 1 Charge."
        if (battle.cyreneEffect(me).active) gainCharge(1)
        promote()
      },
      { priority: -100 },
    )

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: scalings.basic * lv.ratio('basic', '141201', 0), hit: 0, toughness: TOUGHNESS_BASIC }],
              })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => useSkill(checkTarget(target), false),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () => {
            // Given before the action opens: it is not a buff the Ultimate "uses on one ally" (Sacerdos' must not count it),
            // and it is on the holder when her damage is priced.
            if (holder === undefined) {
              grant(battle.members.find((m) => standing(m.key))!.key)
              refreshAtk()
            }
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              triggers = ADDITIONAL_TRIGGERS
              gainCharge(ULT_CHARGE)
              const scaling = scalings.ult * lv.ratio('ult', '141203', 0) + (e >= 4 ? E4_ULT_MULTIPLE : 0)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling, hit: 0, toughness: TOUGHNESS_ULT }] })
            })
          },
        },
      },

      quantities: {
        charge: () => charge,
        peerage: () => peerage(),
        has_military_merit: () => holder !== undefined,
        talent_triggers_left: () => triggers,
        coup_de_main_skipped: () => coupSkipped,
      },

      attackerState: () => {
        const holds = holder === me
        const injected: InjectedBuff[] = []
        if (holds) {
          // Her own Merit. Fribbels gives these to a teammate only, so they are supplied here. The ATK does not count for B1.
          const bonus = talentShare * atk
          injected.push(
            { stat: 'ATK', value: bonus, target: 'self', label: 'Cerydra Military Merit ATK' },
            { stat: 'UNCONVERTIBLE_ATK', value: bonus, target: 'self', label: 'Cerydra Military Merit ATK' },
          )
          if (e >= 1) injected.push({ stat: 'DEF_PEN', value: E1_DEF_PEN, target: 'self', label: 'Cerydra E1' })
          if (e >= 2) injected.push({ stat: 'DMG_PERCENT', value: E2_HOLDER_DMG, target: 'self', label: 'Cerydra E2' })
          if (e >= 6) injected.push({ stat: 'RES_PEN', value: E6_RES_PEN, target: 'self', label: 'Cerydra E6' })
        }
        return {
          extraHits: [ADDITIONAL],
          characterConditionals: {
            spdBuff: modifiers.has(me, SPD_MODIFIER),
            crBuff: lv.major(2),
            atkToCd: lv.major(1),
            e2DmgBoost: e >= 2 && teammateHolds(),
            e4UltDmg: e >= 4,
            e6Buffs: e >= 6 && teammateHolds(),
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const who: UnitId = attacker.key
        const holds = who === holder
        const noble = holds && peerage()
        const spd = modifiers.has(who, SPD_MODIFIER)
        const injected: InjectedBuff[] = noble
          ? [
              ...levelBuff('CRIT_DMG', cdDelta, 'team', 'Cerydra Peerage CRIT DMG', { damageType: 'SKILL' }),
              ...levelBuff('RES_PEN', resPenDelta, 'team', 'Cerydra Peerage RES PEN', { damageType: 'SKILL' }),
            ]
          : []
        // Fribbels' own switch only knows a holder, and gives the SPD to the memosprite of an owner whose single-ally buffs go there
        // first (Hyacine), while the timeline has it on the character. So it is supplied here. It outlives the Merit when that moves.
        if (spd) injected.push({ stat: 'SPD', value: SPD_BONUS, target: 'attacker', label: 'Cerydra Vici SPD' })
        return {
          characterConditionals: {
            militaryMerit: holds,
            peerage: noble,
            teammateATKValue: holds ? atk * (talentShare / scalings.talentAtkShare) : 0,
            spdBuff: false,
            cyreneSpecialEffect: holds && battle.cyreneEffect(me).active,
            e1DefPen: e >= 1,
            e2DmgBoost: e >= 2,
            e6Buffs: e >= 6,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      onBattleStart: ({ techniques }) => {
        if (techniques) useSkill(battle.members[0]!.key, true)
      },
    }
  },
}
