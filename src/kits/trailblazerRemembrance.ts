import type { Battle, HitPart, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import { JOINT_ATTACK } from '../equipment/heroOfTriumphantSong'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Trailblazer (Remembrance), 8007 and 8008 (the same kit: the two level tables and texts differ only in ids), Ice, 160 energy,
 * with the memosprite Mem. From the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 8007`), the ability scripts (game data
 * fe15a954: `Avatar_PlayerBoy_30_Ability.json`, `Servant_PlayerBoyServant_30_Ability.json`) and Fribbels' `TrailblazerRemembrance.ts`.
 * Max levels by eidolon: Skill and Talent Lv12 and Memosprite Talent Lv7 from E3; Ultimate Lv12, Basic ATK and Memosprite Skill
 * Lv7 from E5.
 *
 * Abilities
 * - Basic ATK: 100% ATK (110% at E5) to one enemy, +20 energy, +1 Skill Point, toughness 30.
 * - Skill (-1 SP, +30 energy): summons Mem, or restores 60% (66%) of Mem's Max HP and gives it 10% Charge.
 * - Ultimate (160 energy, +5): summons Mem, +40% Charge, then Mem deals 240% (264%) ATK to all enemies, toughness 60; 1 "Epic"
 *   (max 2) after it (trace "Unfinished Epilogue", a special trace with no prerequisite; taken as unlocked).
 * - Enhanced Basic ATK (with Epic and Mem on the field): consumes 1 Epic; a Joint ATK (action 'joint_attack') of 120% (132%) ATK
 *   each from Trailblazer and Mem to all enemies, toughness 15 + 15, +30 energy, +1 Skill Point; then Mem gets 10% Charge.
 * - Talent: Mem has SPD 130 and Max HP 80% (86%) of Trailblazer's + 640 (688), aggro 100. 1% Charge for every 10 energy all allies
 *   regenerate while Mem is on the field (the pool is emptied when Mem is summoned; the remainder carries).
 * - Mem's "Baddies! Trouble!" (its turn below 100% Charge): 4 bounces of 36% (39.6%) ATK, toughness 15 each, then 90% (99%) to all,
 *   toughness 30; +10 energy. "Lemme! Help You!" (its turn at 100%): uses all Charge, advances one ally 100% (not Mem itself) and
 *   gives "Mem's Support" for 3 turns; +10 energy. Reaching 100% makes Mem act at once.
 * - Mem's talents: +50% Charge when summoned; Trailblazer advances 25% when Mem leaves; while Mem is on the field all allies have
 *   CRIT DMG equal to 12% (13.2%) of Mem's CRIT DMG + 24% (26.4%).
 * - "Mem's Support": 28% (30%) of each instance of DMG again as True DMG.
 * - Traces: B1 at battle start she advances 30%; the first summon gives +40% Charge. B2 Baddies gives +5% Charge (before its hits).
 *   B3 for every 10 Max Energy of the holder above 100, +2% True DMG, up to +20%.
 * - E1: the holder has +10% CRIT Rate, and its memosprite shares the Support. E2: another ally memosprite's action: 8 energy, once
 *   until Trailblazer's next turn. E4: an ally with 0 Max Energy using an ability: +3% Charge, and its True DMG +6%. E6: Ultimate
 *   CRIT Rate 100%.
 * - Technique: enemies are delayed 50% as the battle starts.
 *
 * Pricing. Fribbels' BASIC hit 0 (and hit 1, Mem's half of the Joint ATK), ULT hit 0 and MEMO_SKILL hit 0. From E1 the True DMG
 * and CRIT Rate of Mem's Support go through Fribbels' switches. Below E1 the switch is left off and the True DMG injected, because
 * Fribbels aims it at a "single target", which is the memosprite for characters such as Evernight. The Trace B3 share is injected (Fribbels does not round it down to
 * whole steps of 10 energy, the text and script do), as are the level differences and E4's share on a holder's memosprite. Mem's
 * CRIT DMG for the aura is read back from the kernel as the difference the aura makes to her own CRIT DMG, so buffs that the game
 * does not let a conversion copy are left out.
 *
 * Readings:
 * - "Mem's Support" lasts 3 of the holder's turn ends, the turn it was given in not counted (the script names no phase).
 * - The energy share of B3 uses the holder's base Max Energy.
 * - Mem's CRIT DMG includes buffs only memosprites get (Evernight's Trace), so the aura copies them.
 *
 * IN-GAME CHECK: Baddies! Trouble! bounces take 15 (5 shown) toughness EACH (script: each hit's StanceValue is the listed single-
 * target 15); Fribbels has 45 (15 shown) for the whole ability.
 * IN-GAME CHECK: E4 also counts Mem's own abilities and other memosprites' (the script's list includes memosprites, which have no
 * energy), so Mem gains 3% per Baddies.
 * IN-GAME CHECK: E2 counts another memosprite's follow-ups too (script: it also listens for inserted abilities).
 *
 * NOT MODELLED:
 * - Who Mem's Support goes to is not in the scenario yet (no schema/kit-options file): `supportTarget` of the factory, by default
 *   the first other member standing, with a warning. Mem's Support on a memosprite (Mem included) cannot be chosen.
 * - Cyrene's Ode to Genesis beyond Fribbels' stat shares from her side: Demiurge's extra turn after the Enhanced Basic ATK.
 * - Energy that is set rather than gained (Cyrene filling allies' energy) gives no Charge.
 * - The Technique's damage (technique damage stays out, as for the other kits) and the Crowd Control dispel on Mem.
 */

export const MEM_SPD = 130
/** 100 aggro in the game data, over 25 per point. */
const MEM_AGGRO = 4
const MAX_ENERGY = 160
const ENERGY_BASIC = 20
const ENERGY_ENHANCED = 30
const ENERGY_SKILL = 30
const ENERGY_ULT = 5
const ENERGY_MEMO = 10
const E2_ENERGY = 8
const FULL_CHARGE = 100
const ENERGY_PER_CHARGE = 10
const SUMMON_CHARGE = 50
const FIRST_SUMMON_CHARGE = 40
const SKILL_CHARGE = 10
const ULT_CHARGE = 40
const ENHANCED_CHARGE = 10
const B2_CHARGE = 5
const E4_CHARGE = 3
const B1_ADVANCE = 0.3
const GONE_ADVANCE = 0.25
const TECHNIQUE_DELAY = 0.5
export const SUPPORT_TURNS = 3
const EPIC_MAX = 2
const BOUNCES = 4
/** Mem's Support below E1 (Memosprite Skill Lv6; only E5 raises it). */
const SUPPORT_TRUE_DMG = 0.28
const E4_TRUE_DMG = 0.06
const B3_PER_STEP = 0.02
const B3_CAP = 0.2
const CD_SLIDER_MAX = 4

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_JOINT_HALF = 15
const TOUGHNESS_BOUNCE = 15
const TOUGHNESS_MEMO_AOE = 30
const EPSILON = 1e-9

export const SUPPORT_MODIFIER = 'trailblazerRemembrance.mems_support'
export const memId = (me: string): UnitId => `${me}.mem`

export interface TrailblazerRemembranceOptions {
  /** The member "Lemme! Help You!" is used on. Left out: the first other member standing (a warning says so). */
  supportTarget?: string
}

/** Trace B3's share for a holder with this Max Energy: whole steps of 10 above 100, 2% each, up to 20%. */
export const energyTrueDmg = (maxEnergy: number): number =>
  Math.min(B3_CAP, Math.max(0, Math.floor((maxEnergy - 100) / 10 + EPSILON)) * B3_PER_STEP)

export function makeTrailblazerRemembrance(characterId: '8007' | '8008', options: TrailblazerRemembranceOptions = {}): Kit {
  return {
    characterId,
    path: 'Remembrance',
    element: 'Ice',
    maxEnergy: MAX_ENERGY,
    abilityVersions: [0],
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'memo_skill', 'memo_talent'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party } = battle
      const { modifiers } = timeline
      const me = self.key
      const e = self.eidolon
      const mem = memId(me)
      const lv = levelsOf(self)
      const [b1, b2, b3] = [lv.major(1), lv.major(2), lv.major(3)]
      const e3 = e >= 3
      const e5 = e >= 5
      const basicId = `${characterId}01`
      const enhancedId = `${characterId}08`
      const skillId = `${characterId}02`
      const ultId = `${characterId}03`
      const talentId = `${characterId}04`
      const memoSkillId = `1${characterId}01`
      const memoTalentId = `1${characterId}03`
      const supportId = `1${characterId}07`

      const s = {
        basic: (e5 ? 1.1 : 1) * lv.ratio('basic', basicId, 0),
        enhanced: (e5 ? 1.32 : 1.2) * lv.ratio('basic', enhancedId, 0),
        ult: (e5 ? 2.64 : 2.4) * lv.ratio('ult', ultId, 0),
        bounce: (e5 ? 0.396 : 0.36) * lv.ratio('memo_skill', memoSkillId, 0),
        final: (e5 ? 0.99 : 0.9) * lv.ratio('memo_skill', memoSkillId, 2),
        heal: (e3 ? 0.66 : 0.6) * lv.ratio('skill', skillId, 0),
        hpShare: (e3 ? 0.86 : 0.8) * lv.ratio('talent', talentId, 1),
        hpFlat: (e3 ? 688 : 640) * lv.ratio('talent', talentId, 3),
      }
      /** Fribbels' CRIT DMG aura numbers (the maximum level's) and the member's difference from them. */
      const aura = { share: e3 ? 0.132 : 0.12, flat: e3 ? 0.264 : 0.24 }
      const auraDelta = { share: lv.delta('memo_talent', memoTalentId, 0), flat: lv.delta('memo_talent', memoTalentId, 1) }
      const trueDmgDelta = lv.delta('memo_skill', supportId, 0)

      let present = false
      let charge = 0
      /** Energy regenerated by allies that has not made 1% Charge yet. */
      let pool = 0
      let epic = 0
      let firstSummon = true
      let e2Ready = true
      let warned = false
      let started = false
      /** Mem's CRIT DMG that a conversion can copy, read from the kernel between actions. */
      let memCd = 0
      /** The kernel is being asked without the aura, to measure it. */
      let auraOff = false
      let reading = false
      /** The Joint ATK is being dealt: Fribbels' two-hit Basic ATK. */
      let jointing = false

      const alive = () => !party.get(me).downed

      const refresh = () => {
        if (!started || reading || !present || !alive()) return
        reading = true
        try {
          auraOff = true
          const without = battle.combatStats(me).CD
          auraOff = false
          memCd = (battle.combatStats(me).CD - without - aura.flat) / aura.share
        } finally {
          auraOff = false
          reading = false
        }
      }

      // ---------------------------------------------------------------- Charge

      const gainCharge = (n: number) => {
        if (!present || !(n > 0)) return
        charge = Math.min(FULL_CHARGE, charge + n)
        // "When the Charge reaches 100%, Mem immediately takes action."
        if (charge >= FULL_CHARGE - EPSILON) timeline.advance(mem, 1)
      }

      timeline.bus.on('energyGained', ({ amount }) => {
        if (!present) return
        pool += amount
        const whole = Math.floor(pool / ENERGY_PER_CHARGE + EPSILON)
        pool -= whole * ENERGY_PER_CHARGE
        gainCharge(whole)
      })

      timeline.bus.on('actionStarted', ({ actor, owner, kind }) => {
        refresh()
        if (!alive()) return
        // E2: "When ally memosprites (aside from Mem) take action".
        if (e >= 2 && e2Ready && owner !== undefined && owner !== me && kind !== 'trigger') {
          e2Ready = false
          party.gainEnergy(me, E2_ENERGY)
        }
        // E4: "an ally target with 0 Max Energy actively uses an ability".
        if (e >= 4 && present && (kind === 'basic' || kind === 'skill' || kind === 'ultimate')) {
          if (owner !== undefined || (battle.isCharacter(actor) && battle.member(actor).kit.maxEnergy <= 0)) gainCharge(E4_CHARGE)
        }
      })
      timeline.bus.on('actionUsed', refresh)
      timeline.bus.on('turnStart', ({ unit }) => {
        if (unit === me) e2Ready = true
        refresh()
      })
      timeline.bus.on('modifierApplied', ({ modifier }) => {
        if (modifier.target === me || modifier.target === mem) refresh()
      })
      timeline.bus.on('modifierRemoved', ({ modifier }) => {
        if (modifier.target === me || modifier.target === mem) refresh()
      })

      // ---------------------------------------------------------------- Mem

      const summon = () => {
        const maxHp = s.hpShare * battle.combatStats(me).HP + s.hpFlat
        battle.addMemosprite({ id: mem, owner: me, name: 'mem', maxHp, baseAggro: MEM_AGGRO, baseSpd: MEM_SPD, takeTurn: memTurn })
        present = true
        charge = 0
        pool = 0
        gainCharge(SUMMON_CHARGE)
        if (firstSummon && b1) gainCharge(FIRST_SUMMON_CHARGE)
        firstSummon = false
        refresh()
      }

      timeline.bus.on('memospriteRemoved', ({ unit, reason }) => {
        if (unit !== mem || !present) return
        present = false
        charge = 0
        pool = 0
        if (reason !== 'ownerDowned' && alive()) timeline.advance(me, GONE_ADVANCE)
      })

      const supportTarget = (): string => {
        const chosen = options.supportTarget
        if (chosen !== undefined) {
          if (!battle.isCharacter(chosen)) throw new PolicyError(`${me}'s Mem's Support target "${chosen}" is not a member of the team`)
          if (!party.get(chosen).downed) return chosen
        }
        const fallback = battle.members.find((m) => m.key !== me && !party.get(m.key).downed)?.key ?? me
        if (!warned) {
          warned = true
          battle.warn({
            severity: 'warning',
            code: 'kit-option-default-used',
            member: me,
            message: `No target for Mem's "Lemme! Help You!" was given (or it is downed), so ${fallback} gets it.`,
          })
        }
        return fallback
      }

      const support = () =>
        battle.performAction(mem, 'support', 'skill', () => {
          const target = supportTarget()
          charge = 0
          timeline.advance(target, 1)
          modifiers.apply({ id: SUPPORT_MODIFIER, target, source: me, duration: { turns: SUPPORT_TURNS, tick: 'turnEnd' } })
          party.gainEnergy(me, ENERGY_MEMO)
        })

      const baddies = () =>
        battle.performAction(mem, 'baddies', 'skill', () => {
          if (b2) gainCharge(B2_CHARGE)
          battle.attack({
            attacker: me,
            ability: 'MEMO_SKILL',
            parts: [
              { shape: 'bounce', scaling: s.bounce, hits: BOUNCES, hit: 0, toughness: TOUGHNESS_BOUNCE },
              { shape: 'aoe', scaling: s.final, hit: 0, toughness: TOUGHNESS_MEMO_AOE },
            ],
          })
          party.gainEnergy(me, ENERGY_MEMO)
        })

      function memTurn(): void {
        if (!present || !alive()) return
        if (charge >= FULL_CHARGE - EPSILON) support()
        else baddies()
      }

      // ---------------------------------------------------------------- the pricing state

      const enhanced = () => epic > 0 && present
      const supported = (unit: string) => modifiers.has(unit, SUPPORT_MODIFIER)

      /**
       * What Fribbels' switches do not give a holder of Mem's Support: the level difference, Trace B3 and, on the holder's
       * memosprite (E1), E4's share. `target` is what reaches the holder's own hits and, at E1, its memosprite's.
       */
      const supportBuffs = (holder: Member, target: 'self' | 'team' | 'selfAndMemosprite'): InjectedBuff[] => {
        if (!supported(holder.key)) return []
        const out: InjectedBuff[] = []
        const add = (value: number, on: typeof target, memo: boolean, label: string) => {
          if (Math.abs(value) > 1e-12) out.push({ stat: 'TRUE_DMG', value, target: on, label, ...(memo && { damageType: 'MEMO' as const }) })
        }
        const energy = b3 ? energyTrueDmg(holder.kit.maxEnergy) : 0
        // Below E1 the switch stays off and all of it is supplied here: Fribbels gives it to a "single target", which for a
        // character with a preferred memosprite is the memosprite.
        const own = (e >= 1 ? 0 : SUPPORT_TRUE_DMG) + trueDmgDelta + energy
        add(own, target, false, "Mem's Support")
        if (e >= 1) {
          // The memosprite's copy reads its own Max Energy (none): no Trace B3 share, and E4's.
          const e4 = e >= 4 && holder.kit.maxEnergy > 0 ? E4_TRUE_DMG : 0
          add(e4 - energy, target, true, "Mem's Support on a memosprite")
        } else if (target === 'team') {
          // A teammate's buff can only be aimed at the whole side: take it back off the memosprite.
          add(-own, target, true, "Mem's Support is not the memosprite's")
        }
        return out
      }

      const auraBuffs = (target: 'team' | 'selfAndMemosprite'): InjectedBuff[] => {
        // Also left out while Mem's CRIT DMG is being read: the difference must be Fribbels' own aura alone.
        if (!present || reading) return []
        const value = auraDelta.share * memCd + auraDelta.flat
        if (Math.abs(value) <= 1e-12) return []
        return (['CRIT_DMG', 'UNCONVERTIBLE_CRIT_DMG'] as const).map((stat) => ({ stat, value, target, label: 'Friends! Together! (level)' }))
      }

      const supportSwitches = (holder: Member) => ({
        memsSupport: e >= 1 && supported(holder.key),
        // Injected instead, in whole steps.
        energyTrueDmgValue: false,
        e1CrBuff: e >= 1,
        e4TrueDmgBoost: e >= 4 && holder.kit.maxEnergy <= 0,
      })

      // ---------------------------------------------------------------- actions

      const basicAttack = () =>
        battle.performAction(me, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          party.gainEnergy(me, ENERGY_BASIC)
          battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
        })

      const jointAttack = () =>
        battle.performAction(me, JOINT_ATTACK, 'basic', () => {
          battle.gainSkillPoints(1)
          jointing = true
          try {
            battle.attack({
              attacker: me,
              ability: 'BASIC',
              parts: [
                { shape: 'aoe', scaling: s.enhanced, hit: 0, toughness: TOUGHNESS_JOINT_HALF },
                { shape: 'aoe', scaling: s.enhanced, hit: 1, toughness: TOUGHNESS_JOINT_HALF },
              ],
            })
          } finally {
            jointing = false
          }
          epic -= 1
          gainCharge(ENHANCED_CHARGE)
          party.gainEnergy(me, ENERGY_ENHANCED)
        })

      return {
        actions: {
          basic: { kind: 'basic', canUse: () => true, use: () => (enhanced() ? jointAttack() : basicAttack()) },
          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 1,
            use: () =>
              battle.performAction(me, 'skill', 'skill', () => {
                battle.spendSkillPoints(1)
                if (present) {
                  party.heal(mem, s.heal * party.get(mem).maxHp * (1 + battle.combatStats(me).OHB), me)
                  gainCharge(SKILL_CHARGE)
                } else summon()
                party.gainEnergy(me, ENERGY_SKILL)
              }),
          },
          ultimate: {
            kind: 'ultimate',
            canUse: () => alive() && party.get(me).energy >= MAX_ENERGY,
            use: () =>
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
                if (!present) summon()
                gainCharge(ULT_CHARGE)
                party.gainEnergy(me, ENERGY_ULT)
                battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
                epic = Math.min(EPIC_MAX, epic + 1)
              }),
          },
        },

        quantities: {
          charge: () => charge,
          epic: () => epic,
          mem: () => present,
          enhanced_basic: enhanced,
        },

        attackerState: () => ({
          characterConditionals: {
            // Only the Joint ATK reads the two-hit Basic ATK.
            enhancedBasic: jointing,
            memoSkillHits: BOUNCES,
            teamCdBuff: present && !auraOff,
            ...supportSwitches(self),
            e6UltCrBoost: e >= 6,
          },
          injectedBuffs: [...supportBuffs(self, e >= 1 ? 'selfAndMemosprite' : 'self'), ...auraBuffs('selfAndMemosprite')],
        }),

        teammateState: (attacker: Member): TeammateState => ({
          characterConditionals: {
            teamCdBuff: present,
            memCDValue: Math.min(CD_SLIDER_MAX, Math.max(0, memCd)),
            ...supportSwitches(attacker),
          },
          injectedBuffs: [
            ...supportBuffs(attacker, 'team'),
            ...auraBuffs('team'),
            // Fribbels' slider stops at 400%: what is above it is supplied here.
            ...(present && memCd > CD_SLIDER_MAX
              ? (['CRIT_DMG', 'UNCONVERTIBLE_CRIT_DMG'] as const).map((stat) => ({
                  stat, value: aura.share * (memCd - CD_SLIDER_MAX), target: 'team' as const, label: 'Friends! Together! above the slider',
                }))
              : []),
          ],
        }),

        onBattleStart: ({ techniques }) => {
          started = true
          if (b1) timeline.advance(me, B1_ADVANCE)
          if (techniques) for (const enemy of battle.enemies.ids) timeline.delay(enemy, TECHNIQUE_DELAY)
        },
      }
    },
  }
}

export const TrailblazerRemembrance: Kit = makeTrailblazerRemembrance('8007')
/** The same kit under the other id (8008). */
export const TrailblazerRemembranceStelle: Kit = makeTrailblazerRemembrance('8008')
