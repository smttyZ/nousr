import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { AttackerState, Kit, KitInstance, TeammateState } from './kit'

/**
 * Hanya (1215), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1215`) and the ability script
 * (`ability-script.mjs 1215`, Avatar_Hanya_00). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1200/Hanya.ts.
 * Harmony, Physical, 140 energy.
 *
 * - Basic ATK: +20 energy, +1 Skill Point, 100% ATK (110% at E3), toughness 30.
 * - Skill: -1 Skill Point, +30 energy, 240% ATK (264% at E3) on the primary enemy, toughness 60, then "Burden" on it (the script
 *   applies it after the damage). Only the latest Burden exists.
 * - Burden: every 2 Basic ATKs, Skills or Ultimates that ally characters use on the enemy (she included) recover 1 Skill Point,
 *   after the second one; after 2 such recoveries Burden goes. Follow-Up ATKs, memosprite and summon actions do not count.
 *   The Skill that applies Burden does not count, and applying it again starts a fresh one (2 recoveries, count 0).
 *   An action counts at the chance it hit the enemy (K17).
 * - Talent: an ally using a Basic ATK, Skill or Ultimate on a Burdened enemy deals 30% more DMG (33% at E5, +10% at E6) for 2 of
 *   its turns, that action included. The text and script give a buff on the ally to all its DMG (the script's
 *   AllDamageTypeAddedRatio), so Follow-Ups and Additional DMG get it too; Fribbels limits it to Basic, Skill and Ultimate, so its
 *   switch stays off and the buff is injected. The enemy the ally aims at is not known when an action starts: while Burden is on the
 *   primary enemy, every attacking action of a Basic ATK, Skill or Ultimate is taken as aimed at it.
 * - Ultimate (one ally, herself allowed): 140 energy, then +5. The ally's SPD rises by 20% of Hanya's (21% at E5) and its ATK by
 *   60% (64.8%) for 2 of its turns (3 at E4). Her SPD is read when the Ultimate is used and kept (the script passes the value in),
 *   without the SPD her own Ultimate already gave her.
 * - Traces: Scrivener (B1): whoever triggers a recovery gets ATK +10% for 1 turn. Reanimated (B3): she gets 2 energy per recovery.
 * - E2: after the Skill, her SPD +20% for 1 turn. E3: Skill +2, Basic ATK +1. E4: the Ultimate lasts 1 turn longer. E5: Ultimate
 *   +2, Talent +2. E6: the Talent's DMG +10%.
 * - Technique (only with techniques on, one enemy only): Burden on the enemy at the start of battle. Its damage is out, as for the
 *   other kits.
 *
 * IN-GAME CHECK: whether the Skill that applies (or re-applies) Burden counts towards it (read as no: the text says Burden is
 * applied after the DMG; the script listens "after skill use", which may include it).
 * IN-GAME CHECK: what re-applying Burden to the same enemy keeps (read as nothing: a fresh Burden).
 * IN-GAME CHECK: whether Burden counts as a debuff (read as yes).
 *
 * NOT MODELLED:
 * - Netherworld (B2): a recovery when a Burdened enemy is defeated, and E1's action advance when her Ultimate's target defeats
 *   an enemy. Enemies never die.
 * - The technique's damage, and, with more than one enemy, its Burden on a random enemy: the run stops (set her technique off).
 * - An ally's ATK boost and her SPD reach its memosprite as far as the owner's buffs do.
 */

const MAX_ENERGY = 140
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TRACE_ENERGY = 2
const USES_PER_RECOVERY = 2
const RECOVERIES = 2
const TALENT_TURNS = 2
const E6_DMG = 0.1
const ATK_TRACE_TURNS = 1
const E2_SPD = 0.2
const E2_TURNS = 1
const ULT_TURNS = 2
const EPSILON = 1e-9
const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60

export const HANYA_BURDEN = 'hanya.burden'
export const HANYA_TALENT = 'hanya.talent_dmg'
export const HANYA_TRACE_ATK = 'hanya.trace_atk'
export const HANYA_ULT = 'hanya.ultimate'
export const HANYA_E2 = 'hanya.e2_spd'

export function hanyaScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 2.64 : 2.4,
    talentDmg: eidolon >= 5 ? 0.33 : 0.3,
    ultAtk: eidolon >= 5 ? 0.648 : 0.6,
    ultSpd: eidolon >= 5 ? 0.21 : 0.2,
    ultTurns: ULT_TURNS + (eidolon >= 4 ? 1 : 0),
  }
}

const COUNTED = new Set(['basic', 'skill', 'ultimate'])

export const Hanya: Kit = {
  characterId: '1215',
  path: 'Harmony',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  // B2 only acts when an enemy is defeated, which never happens, so locked or not it changes nothing.
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = hanyaScalings(e)
    const talentDmg = s.talentDmg + lv.delta('talent', '121504', 0) + (e >= 6 ? E6_DMG : 0)
    const atkDelta = lv.delta('ult', '121503', 0)
    const spdDelta = lv.delta('ult', '121503', 2)
    const spdShare = s.ultSpd + spdDelta

    /** The one Burden: its enemy, uses towards the next recovery and recoveries so far. `serial` tells one Burden from the next. */
    let burden: { enemy: UnitId, uses: number, recoveries: number, serial: number } | undefined
    let serial = 0
    /** Each ally's Ultimate SPD reading. */
    const ultSpd = new Map<string, number>()
    /** Basic ATKs, Skills and Ultimates of ally characters now in progress, with the Burden they started against. */
    const inFlight: { actor: string, enemy: UnitId | undefined, serial: number | undefined }[] = []

    const removeBurden = () => {
      if (!burden) return
      modifiers.remove(burden.enemy, HANYA_BURDEN)
      burden = undefined
    }

    const applyBurden = (enemy: UnitId) => {
      removeBurden()
      burden = { enemy, uses: 0, recoveries: 0, serial: ++serial }
      battle.applyDebuff({ id: HANYA_BURDEN, target: enemy, source: me })
    }

    const talentOn = (who: string) =>
      modifiers.has(who, HANYA_TALENT) || inFlight.some((a) => a.actor === who && a.enemy !== undefined && a.enemy === battle.primary)

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (!COUNTED.has(kind) || !battle.isCharacter(actor)) return
      const on = party.get(me).downed ? undefined : burden
      inFlight.push({ actor, enemy: on?.enemy, serial: on?.serial })
    })

    timeline.bus.on('actionUsed', (action) => {
      if (!COUNTED.has(action.kind) || !battle.isCharacter(action.actor)) return
      const index = inFlight.map((a) => a.actor).lastIndexOf(action.actor)
      if (index < 0) return
      const [started] = inFlight.splice(index, 1)
      const enemy = started!.enemy
      if (enemy === undefined || party.get(me).downed) return
      const hit = action.hitChance[enemy] ?? (action.debuffed.includes(enemy) ? 1 : 0)
      if (!(hit > 0)) return
      modifiers.apply({ id: HANYA_TALENT, target: action.actor, source: me, duration: { turns: TALENT_TURNS, tick: 'turnEnd' } })
      // Counted only for the Burden that was there when the action started: not for the one a Skill has just applied.
      if (!burden || burden.serial !== started!.serial) return
      burden.uses += hit
      if (burden.uses < USES_PER_RECOVERY - EPSILON) return
      burden.uses = Math.max(0, burden.uses - USES_PER_RECOVERY)
      burden.recoveries += 1
      if (burden.recoveries >= RECOVERIES) removeBurden()
      battle.gainSkillPoints(1, me)
      if (lv.major(1)) {
        modifiers.apply({ id: HANYA_TRACE_ATK, target: action.actor, source: me, duration: { turns: ATK_TRACE_TURNS, tick: 'turnEnd' } })
      }
      if (lv.major(3)) party.gainEnergy(me, TRACE_ENERGY)
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) removeBurden()
    })

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new Error(`${me}'s Ultimate needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new Error(`${me}'s Ultimate target "${target}" is not an ally character`)
      if (party.get(target).downed) throw new Error(`${me}'s Ultimate target "${target}" is downed`)
      return target
    }

    const ultFlat = (who: string) => (modifiers.has(who, HANYA_ULT) ? spdShare * (ultSpd.get(who) ?? 0) : 0)

    /** The level differences of what the Ultimate gives an ally that Fribbels applies at the maximum level. */
    const ultDeltas = (who: string): InjectedBuff[] =>
      modifiers.has(who, HANYA_ULT)
        ? [
            ...levelBuff('ATK_PERCENT', atkDelta, 'team', 'Hanya Ultimate ATK'),
            ...levelBuff('SPD', spdDelta * (ultSpd.get(who) ?? 0), 'team', 'Hanya Ultimate SPD'),
          ]
        : []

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
                parts: [{ shape: 'single', scaling: s.basic * lv.ratio('basic', '121501', 0), hit: 0, toughness: TOUGHNESS_BASIC }],
              })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              const target = battle.primary
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{ shape: 'single', scaling: s.skill * lv.ratio('skill', '121502', 0), hit: 0, toughness: TOUGHNESS_SKILL }],
              })
              applyBurden(target)
              if (e >= 2) {
                modifiers.apply({ id: HANYA_E2, target: me, source: me, spdPct: E2_SPD, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
              }
            }),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: (target) => {
            const ally = checkTarget(target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              const spd = timeline.spd(me) - ultFlat(me)
              ultSpd.set(ally, spd)
              modifiers.apply({
                id: HANYA_ULT,
                target: ally,
                source: me,
                spdFlat: spdShare * spd,
                duration: { turns: s.ultTurns, tick: 'turnEnd' },
              })
            })
          },
        },
      },

      quantities: {
        burden_active: () => burden !== undefined,
        burden_uses: () => burden?.uses ?? 0,
        burden_recoveries_left: () => (burden ? RECOVERIES - burden.recoveries : 0),
      },

      attackerState: (): AttackerState => {
        const own = modifiers.has(me, HANYA_ULT)
        const injected: InjectedBuff[] = [
          ...(talentOn(me) ? [{ stat: 'DMG_PERCENT' as const, value: talentDmg, target: 'self' as const, label: 'Hanya Talent' }] : []),
          // Fribbels gives her own Ultimate only a SPD conversion of her live SPD, so it is injected from the kept reading.
          ...(own
            ? [
                { stat: 'ATK_PERCENT' as const, value: s.ultAtk + atkDelta, target: 'self' as const, label: 'Hanya Ultimate ATK' },
                { stat: 'SPD' as const, value: ultFlat(me), target: 'self' as const, label: 'Hanya Ultimate SPD' },
              ]
            : []),
        ]
        return {
          characterConditionals: {
            ultBuff: false,
            targetBurdenActive: false,
            burdenAtkBuff: modifiers.has(me, HANYA_TRACE_ATK),
            e2SkillSpdBuff: modifiers.has(me, HANYA_E2),
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const who = attacker.key
        const ult = modifiers.has(who, HANYA_ULT)
        const injected: InjectedBuff[] = [
          ...(talentOn(who) ? [{ stat: 'DMG_PERCENT' as const, value: talentDmg, target: 'team' as const, label: 'Hanya Talent' }] : []),
          ...ultDeltas(who),
        ]
        return {
          characterConditionals: {
            ultBuff: ult,
            teammateSPDValue: ult ? (ultSpd.get(who) ?? 0) : 0,
            targetBurdenActive: false,
            burdenAtkBuff: modifiers.has(who, HANYA_TRACE_ATK),
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        if (battle.enemies.ids.length > 1) {
          throw new Error(
            "NOT MODELLED: Hanya's technique puts Burden on a random enemy, and the simulator has one Burden on one enemy. " +
              'With more than one enemy, set her "technique" to false.',
          )
        }
        applyBurden(battle.primary)
      },
    }
  },
}
