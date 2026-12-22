import type { Battle, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff, InjectedDamageType, InjectedStat } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Himeko • Nova (1510), from the 4.7 in-game text (`node tools/gamedata/kit-text.mjs 1510`), the ability script
 * (`node tools/gamedata/ability-script.mjs 1510 --json`) and Fribbels' `HimekoNova.ts`
 * (`vendor/hsr-optimizer/src/lib/conditionals/character/1500/HimekoNova.ts`). Erudition, Fire, 150 energy.
 *
 * Numbers (Lv10 -> Lv12; Basic Lv6 -> Lv7): Basic 100% -> 110% (E3). Skill: team DMG +20% -> +22% (E5). Ultimate (E3): Hyperluminal
 * Particle Beam 32% -> 35.2% AoE; Orbital Annihilation Pulse 20% -> 22% AoE + 30% -> 33% per random instance; Final Hit 3 x
 * 80% -> 88%. Talent (E5): CRIT DMG +80% -> +88%, All-Type RES PEN +20% -> +22%; Assist Skill used by her 200% -> 220% AoE + 4 x
 * 32% -> 34.8%, by an ally 160% -> 176% AoE + 3 x 24% -> 26.4%; Verdict DMG +100% -> +110% (and Ultimate DMG the same again);
 * Decimation team CRIT DMG +100% -> +110% (and Skill CRIT DMG the same again). Energy: Basic +20 and +1 SP, Skill +30 and -1 SP,
 * Assist Skill +18 and no SP, Ultimate costs 150 and gives +5.
 *
 * ACTIONS
 * - `basic`, `skill`, `ultimate`, and `assist`: her own Assist Skill, taken on her turn in place of Basic ATK or Skill. It counts as
 *   using her Skill (action kind 'skill'; Fribbels prices it as ability UNIQUE with damage types SKILL and ASSIST, which the script's
 *   `MAvatar_HimekoNova_00_AssistAsBpSkill` (RegardAsAttackType Assist -> Skill) agrees with).
 * - `assistBy(ally)` on the instance is an ALLY using the Assist Skill. It is built and tested, but no policy rule can reach it:
 *   giving other members an action is a design decision (NOT MODELLED below).
 *
 * WHAT IS KEPT WHERE
 * - Navigator's Semaphore: a modifier on her, 3 turns counted at the start of HER turns (the script's recovery fires first, then the
 *   countdown, so the third turn start still recovers a use and then ends it).
 * - Assist Skill uses: one team pool (cap 1, E2 2), 1 at battle start, refilled by her Skill, +1 (E2 +2) at her turn start under the
 *   Semaphore. With B1 ("Whither...") her own launches consume none; at her turn start with the pool full she gains 5 energy.
 * - The Talent's CRIT DMG, RES PEN and weakness-ignoring start with the first Assist Skill (including that one) and stay for the
 *   battle. Script: `MAvatar_HimekoNova_00_CoDrive_Base` is added in OnBeforeSkillUse for Skill51/52/53 (the Assist Skills) and
 *   nowhere else, and only replaced by the next one. The text is ambiguous ("Using Assist Skill is considered as ... Himeko • Nova
 *   gains ..."). Fribbels has them as one switch, on by default (`assistSkillBuff`).
 * - Source Energy: cap 3 (E6 6). Each beam +1 (E6 +2), B3 +3 when the Ultimate is used, E6 +1 per Assist Skill. A Pulse consumes ALL of
 *   it (script: three Pulse variants by stored amount) and adds that many random instances if 2 or more.
 * - Verdict / Decimation: set by the companion who last used the Assist Skill, lasting until replaced. Their counters are kept when
 *   the mode changes. Free launches: at most 2 (E1 3) between Ultimates, at no cost, and they grant no Charge.
 *
 * THE ULTIMATE, a player choice made here: a Pulse is used as soon as Source Energy is full, a Beam otherwise; after the sixth Beam the
 * automatic Pulse and Final Hit. This is Fribbels' sequence (Pulse, 3 Beams, Pulse, 3 Beams, Pulse, Final Hit). Toughness, internal
 * units: Beam 6 to all, Pulse 6 to all and 6 per random instance, Final Hit 12 per instance; single target that sums to the text's
 * 0/144/0.
 *
 * IN-GAME CHECK
 * (a) The Talent's buffs: from the first Assist Skill on, and do they stay? Look at her CRIT DMG before her first Assist and 5
 *     turns after it.
 * (b) The Assist Skill uses: one pool for the team, or one per ally? Skill, then have two allies use it in a row.
 * (c) Turn start with the pool not full and the Semaphore up: is the 5 energy (B1) checked before or after the recovery? Built: before.
 * (d) Which companions give Verdict and which Decimation (built: Trailblazer, Dan Heng, Sunday -> Verdict; March 7th, Welt, Himeko,
 *     Evernight -> Decimation; from a guide, https://mobalytics.gg/blog/honkai-star-rail/himeko-nova-guide/, the text names none).
 * (e) Decimation Charge: does her own attack count as "enemy targets hit by allies", and is it counted per action or per hit? Built:
 *     yes, per distinct enemy per action (expected number).
 * (f) Charge at 9 with no free launch left: held (built), or lost?
 * (g) The Technique's Skill: free of Skill Points, and does it give the Skill's 30 energy? Built: yes and yes.
 *
 * NOT MODELLED
 * - ALLIES USING THE ASSIST SKILL (no policy rule reaches `assistBy`). So in a scenario there is no Verdict or Decimation, no free
 *   Assist Skill, no ally extra turn (B2, E2), no E6 Source Energy from allies, and no 4 energy to the ally. Damage is understated,
 *   badly so in a team with Trailblaze Companions.
 * - The Fire Weakness Break's Burn (damage over time from a break is not modelled for any character).
 * - The overworld Technique attack (defeating Normal Enemies, its toughness damage), and waves.
 * - Final Hit firing early when enemies die (enemies do not die).
 */

const MAX_ENERGY = 150
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ASSIST_ENERGY = 18
const ALLY_ASSIST_ENERGY = 4
const TRACE_A_ENERGY = 5

const SEMAPHORE_TURNS = 3
const BEAMS = 6
const SOURCE_CAP = 3
const SOURCE_CAP_E6 = 6
const ULT_SOURCE_GAIN = 3
const A6_MIN_SOURCE = 3
const A6_BONUS = 0.3
const E6_MIN_SOURCE = 6
const E6_AOE = 1.6
const FINAL_INSTANCES = 3
const E4_SELF_RES_PEN = 0.1
const VERDICT_ULTS = 2
const DECIMATION_CHARGE = 9
const FREE_LAUNCHES = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_BEAM = 6
const TOUGHNESS_PULSE = 6
const TOUGHNESS_FINAL = 12
const TOUGHNESS_ASSIST_AOE = 30
const TOUGHNESS_ASSIST_BOUNCE = 15

const EPS = 1e-9

export const SEMAPHORE_MODIFIER = 'himekoNova.semaphore'

export type CompanionMode = 'verdict' | 'decimation'

/** Trailblaze Companions by game id, with the mode each gives (IN-GAME CHECK d). Himeko • Nova gives none. */
export const COMPANION_MODES: ReadonlyMap<string, CompanionMode> = new Map<string, CompanionMode>([
  ...['1002', '1213', '1414', '1313', '8001', '8002', '8003', '8004', '8005', '8006', '8007', '8008', '8009', '8010'].map(
    (id) => [id, 'verdict'] as const,
  ),
  ...['1001', '1224', '1003', '1004', '1413'].map((id) => [id, 'decimation'] as const),
])

/** Ability multiples and values by eidolon (E3: Basic Lv7 and Ultimate Lv12; E5: Skill and Talent Lv12). */
export function himekoNovaScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l3 ? 1.1 : 1.0,
    beam: l3 ? 0.352 : 0.32,
    pulseAoe: l3 ? 0.22 : 0.2,
    pulseRandom: l3 ? 0.33 : 0.3,
    finalHit: l3 ? 0.88 : 0.8,
    semaphoreDmg: l5 ? 0.22 : 0.2,
    talentCd: l5 ? 0.88 : 0.8,
    talentResPen: l5 ? 0.22 : 0.2,
    selfAssistAoe: l5 ? 2.2 : 2.0,
    selfAssistRandom: l5 ? 0.348 : 0.32,
    selfAssistHits: eidolon >= 1 ? 5 : 4,
    allyAssistAoe: l5 ? 1.76 : 1.6,
    allyAssistRandom: l5 ? 0.264 : 0.24,
    allyAssistHits: 3,
    verdictDmg: l5 ? 1.1 : 1.0,
    decimationCd: l5 ? 1.1 : 1.0,
  }
}

export interface HimekoNovaInstance extends KitInstance {
  /** An ally uses the Assist Skill (it is their action; the caller ends their turn). Not reachable from a policy yet. */
  assistBy(ally: string): void
}

export const HimekoNova: Kit = {
  characterId: '1510',
  path: 'Erudition',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): HimekoNovaInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const modifiers = timeline.modifiers
    const lv = levelsOf(self)

    const base = himekoNovaScalings(e)
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '151001', 0),
      beam: base.beam * lv.ratio('ult', '151008', 0),
      pulseAoe: base.pulseAoe * lv.ratio('ult', '151009', 0),
      pulseRandom: base.pulseRandom * lv.ratio('ult', '151009', 2),
      finalHit: base.finalHit * lv.ratio('ult', '151014', 1),
      allyAssistAoe: base.allyAssistAoe * lv.ratio('talent', '151022', 0),
      allyAssistRandom: base.allyAssistRandom * lv.ratio('talent', '151022', 2),
      selfAssistAoe: base.selfAssistAoe * lv.ratio('talent', '151022', 3),
      selfAssistRandom: base.selfAssistRandom * lv.ratio('talent', '151022', 5),
    }
    // Buffs Fribbels applies at the maximum level: the difference is injected (K15a).
    const delta = {
      semaphore: lv.delta('skill', '151002', 0),
      talentCd: lv.delta('talent', '151004', 0),
      talentResPen: lv.delta('talent', '151004', 1),
      verdictDmg: lv.delta('talent', '151025', 7),
      verdictUltDmg: lv.delta('talent', '151025', 9),
      decimationCd: lv.delta('talent', '151026', 7),
      decimationSkillCd: lv.delta('talent', '151026', 9),
    }

    const useCap = e >= 2 ? 2 : 1
    const sourceCap = e >= 6 ? SOURCE_CAP_E6 : SOURCE_CAP
    const verdictNeed = e >= 1 ? VERDICT_ULTS - 1 : VERDICT_ULTS
    const chargeNeed = e >= 1 ? DECIMATION_CHARGE - 3 : DECIMATION_CHARGE
    const freeCap = e >= 1 ? FREE_LAUNCHES + 1 : FREE_LAUNCHES

    let uses = 1
    let sourceEnergy = 0
    let assistBuff = false
    let mode: CompanionMode | undefined
    let verdictUlts = 0
    let charge = 0
    let freeUsed = 0
    let freeSerial: number | undefined
    let assistInProgress: 'self' | 'ally' | undefined
    /** Allies owed an extra turn by B2 / E2, and the one in it now (it does not grant another). */
    const owedExtraTurn = new Set<UnitId>()
    let inExtraTurn: UnitId | undefined

    const downed = () => party.get(me).downed
    const semaphore = () => modifiers.get(me, SEMAPHORE_MODIFIER)

    /** What the Skill does besides its action: used by the Skill and the Technique. */
    const raiseSemaphore = () => {
      uses = useCap
      modifiers.apply({ id: SEMAPHORE_MODIFIER, target: me, source: me, duration: { turns: SEMAPHORE_TURNS, tick: 'turnStart' } })
    }

    const launchAssist = (by: 'self' | 'ally', newMode?: CompanionMode, free = false) => {
      battle.performAction(me, 'assist', 'skill', () => {
        if (free) freeSerial = battle.actionSerialInProgress
        assistBuff = true
        if (newMode !== undefined) mode = newMode
        if (e >= 6) sourceEnergy = Math.min(sourceCap, sourceEnergy + 1)
        party.gainEnergy(me, ASSIST_ENERGY)
        assistInProgress = by
        const ally = by === 'ally'
        try {
          battle.attack({
            attacker: me,
            ability: 'UNIQUE',
            parts: [
              { shape: 'aoe', scaling: ally ? s.allyAssistAoe : s.selfAssistAoe, hit: 0, toughness: TOUGHNESS_ASSIST_AOE, ignoresWeakness: true },
              {
                shape: 'bounce',
                scaling: ally ? s.allyAssistRandom : s.selfAssistRandom,
                hits: ally ? s.allyAssistHits : s.selfAssistHits,
                hit: 0,
                toughness: TOUGHNESS_ASSIST_BOUNCE,
                ignoresWeakness: true,
              },
            ],
          })
        } finally {
          assistInProgress = undefined
        }
      })
    }

    const ultimate = () => {
      const ids = battle.enemies.ids
      const ignoresWeakness = assistBuff
      if (lv.major(3)) sourceEnergy = Math.min(sourceCap, sourceEnergy + ULT_SOURCE_GAIN)

      const beam = () => {
        sourceEnergy = Math.min(sourceCap, sourceEnergy + (e >= 6 ? 2 : 1))
        battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.beam, hit: 0, toughness: TOUGHNESS_BEAM, ignoresWeakness }] })
      }
      const pulse = () => {
        const spent = sourceEnergy
        sourceEnergy = 0
        battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.pulseAoe, hit: 0, toughness: TOUGHNESS_PULSE, ignoresWeakness }] })
        if (spent >= 2) {
          const bonus = lv.major(3) && spent >= A6_MIN_SOURCE ? A6_BONUS : 0
          battle.attack({
            attacker: me,
            ability: 'ULT',
            parts: [{ shape: 'bounce', scaling: s.pulseRandom + bonus, hits: spent, hit: 0, toughness: TOUGHNESS_PULSE, ignoresWeakness }],
          })
        }
        if (e >= 6 && spent >= E6_MIN_SOURCE && ids.length > 0) {
          battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: E6_AOE, hit: 0, ignoresWeakness }] })
        }
      }

      let beams = BEAMS
      while (beams > 0) {
        if (sourceEnergy >= sourceCap) pulse()
        else {
          beam()
          beams -= 1
        }
      }
      pulse()
      battle.attack({
        attacker: me,
        ability: 'ULT',
        parts: [{ shape: 'bounce', scaling: s.finalHit, hits: FINAL_INSTANCES, hit: 0, toughness: TOUGHNESS_FINAL, ignoresWeakness }],
      })
    }

    /** A free Assist Skill from Verdict or Decimation, if one is due and left. */
    const launchFreeAssist = () => {
      if (downed() || freeUsed >= freeCap) return
      if (mode === 'verdict' && verdictUlts >= verdictNeed) verdictUlts = 0
      else if (mode === 'decimation' && charge >= chargeNeed - EPS) charge = 0
      else return
      freeUsed += 1
      launchAssist('self', undefined, true)
    }

    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      if (downed()) return
      // The count of free launches resets after she uses her Ultimate.
      if (action.actor === me && action.kind === 'ultimate') freeUsed = 0
      if (mode === 'verdict' && action.kind === 'ultimate' && action.actor !== me && battle.isCharacter(action.actor)) {
        verdictUlts = Math.min(verdictNeed, verdictUlts + 1)
      }
      if (mode === 'decimation' && action.serial !== freeSerial && battle.isAlly(action.actor)) {
        charge = Math.min(chargeNeed, charge + action.expectedEnemiesHit)
      }
      launchFreeAssist()
    })

    timeline.bus.on('turnStart', (turn) => {
      if (turn.extra === true && owedExtraTurn.delete(turn.unit)) inExtraTurn = turn.unit
      if (turn.unit !== me || downed()) return
      if (lv.major(1) && uses >= useCap) party.gainEnergy(me, TRACE_A_ENERGY)
      if (semaphore() !== undefined) uses = Math.min(useCap, uses + (e >= 2 ? 2 : 1))
    })
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === inExtraTurn) inExtraTurn = undefined
    })

    const buff = (stat: InjectedStat, value: number, target: 'self' | 'team', damageType?: InjectedDamageType): InjectedBuff[] =>
      Math.abs(value) < EPS ? [] : [{ stat, value, target, ...(damageType && { damageType }), label: "Himeko • Nova's ability level" }]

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
                parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, ignoresWeakness: assistBuff }],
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
              raiseSemaphore()
            }),
        },
        assist: {
          kind: 'skill',
          canUse: () => uses >= 1,
          use: () => {
            if (uses < 1) throw new Error(`${me}: no Assist Skill use left`)
            if (!lv.major(1)) uses -= 1
            launchAssist('self')
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              ultimate()
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      assistBy(ally: string) {
        const user = battle.member(ally)
        if (ally === me) throw new Error('assistBy is for an ally; her own Assist Skill is the action "assist"')
        if (downed() || party.get(ally).downed) throw new Error(`Assist Skill by ${ally}: ${me} or ${ally} is downed`)
        if (uses < 1) throw new Error(`Assist Skill by ${ally}: no use left`)
        uses -= 1
        party.gainEnergy(ally, ALLY_ASSIST_ENERGY)
        const companion = COMPANION_MODES.get(user.kit.characterId)
        launchAssist('ally', companion)
        if (lv.major(2) && (companion !== undefined || e >= 2) && inExtraTurn !== ally) {
          owedExtraTurn.add(ally)
          battle.grantExtraTurn(ally)
        }
      },

      quantities: {
        semaphore: () => semaphore()?.turnsLeft ?? 0,
        assist_uses: () => uses,
        source_energy: () => sourceEnergy,
        assist_buff: () => assistBuff,
        verdict: () => mode === 'verdict',
        decimation: () => mode === 'decimation',
        verdict_ultimates: () => verdictUlts,
        charge: () => charge,
        free_assists_used: () => freeUsed,
      },

      attackerState: () => {
        const semaphoreUp = semaphore() !== undefined
        return {
          characterConditionals: {
            navigatorsSemaphore: semaphoreUp,
            selfUseAssistSkill: assistInProgress !== 'ally',
            assistSkillBuff: assistBuff,
            companionVerdict: mode === 'verdict',
            companionDecimation: mode === 'decimation',
            e4ResPen: true,
            e6: true,
          },
          injectedBuffs: [
            ...(semaphoreUp ? buff('DMG_PERCENT', delta.semaphore, 'self') : []),
            ...(assistBuff ? [...buff('CRIT_DMG', delta.talentCd, 'self'), ...buff('RES_PEN', delta.talentResPen, 'self')] : []),
            ...(mode === 'verdict'
              ? [...buff('DMG_PERCENT', delta.verdictDmg, 'self'), ...buff('DMG_PERCENT', delta.verdictUltDmg, 'self', 'ULT')]
              : []),
            ...(mode === 'decimation'
              ? [...buff('CRIT_DMG', delta.decimationCd, 'self'), ...buff('CRIT_DMG', delta.decimationSkillCd, 'self', 'SKILL')]
              : []),
          ],
        }
      },

      teammateState: () => {
        const up = !downed()
        const semaphoreUp = up && semaphore() !== undefined
        const buffOn = up && assistBuff
        const decimation = up && mode === 'decimation'
        return {
          characterConditionals: {
            navigatorsSemaphore: semaphoreUp,
            assistSkillBuff: buffOn,
            companionDecimation: decimation,
            e4ResPen: true,
          },
          injectedBuffs: [
            ...(semaphoreUp ? buff('DMG_PERCENT', delta.semaphore, 'team') : []),
            ...(buffOn && e >= 4 ? buff('RES_PEN', delta.talentResPen, 'team') : []),
            ...(decimation
              ? [...buff('CRIT_DMG', delta.decimationCd, 'team'), ...buff('CRIT_DMG', delta.decimationSkillCd, 'team', 'SKILL')]
              : []),
          ],
        }
      },

      onBattleStart({ techniques }) {
        if (!techniques) return
        // Starcharter Cruise: "After entering combat, immediately uses Skill 1 time".
        battle.performAction(me, 'technique', 'skill', () => {
          party.gainEnergy(me, SKILL_ENERGY)
          raiseSemaphore()
        })
      },
    }
  },
}
