import type { Battle, HitPart, Member } from '../battle/battle'
import { PARTICIPANT_IDS, type ElationSkillUse } from '../battle/elation'
import type { EngineEvents } from '../engine/events'
import type { ConditionalValues, InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Aventurine • Waveflair (1513), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1513`), his ability script
 * (`ability-script.mjs 1513`, Avatar_AventurineW_00_Ability.json) and Fribbels' `AventurineWaveflair.ts`. Elation, Quantum, 130
 * energy. Punchline, Aha, Certified Banger and Elation Skills are `battle.elation`'s.
 *
 * Numbers (Lv10 -> the eidolon level): Basic 100% -> 110% (E5), Skill 240% -> 264% (E3), Ultimate 400% -> 432% and SPD +30% -> +33.6%
 * (E5), Skill's / Ultimate's Elation 40% / 72% -> 44% / 79.2% (E3), Elation Skills 60% + 10 x 18% (+ Fervor x 21%) -> 63% -> 66% (E3, E5).
 * Energy: Basic +20, Skill +30, Ultimate costs 130 and gives 5, Elation Skill +5.
 *
 * FERVOR AND THE TALENT (script: `Passive_Energy`, `UpGradeElationSkill_OnceMark`, `Rank06_Mark`)
 * - At 10 Fervor an inserted "Cheers!" with 20 Punchline, used after the action that filled it. Without E1 it does not trigger again
 *   until the Fervor was consumed (`_AlreadyTriggerElationSkill`). With E1, whenever floor(Fervor / 10) takes a new value (30 is the
 *   cap; E2: 50). "All In!" resets both.
 * - After a Talent use, the next Elation Skill IN AN AHA INSTANT is "All In!" (the mark swaps the Instant's button only, so a Talent
 *   use while the mark is up is still "Cheers!"). "All In!" consumes all Fervor before its damage.
 * - E6: from the third Elation Skill on (Talent uses counted) every one is "All In!", and outside an Instant it consumes nothing.
 * - A Talent use inserted during an Aha Instant counts as in the Instant for consumption (`ByIsInElationTime`).
 *
 * Elation Skill hits in the script's order: "Cheers!" 30% AoE, 10 bounces, 30% AoE (toughness 15 / 10 / 15). "All In!" 12% AoE, the
 * 10 bounces and the Fervor bounces, 4 x 12% AoE (toughness 60 on the AoE in five shares, 15 per base bounce, NONE on a Fervor
 * bounce: the script gives them no StanceValue; Fribbels gives them 5 each).
 *
 * "After a teammate uses an attack": an ally action (not his own, not a trigger or a summon's) that reached an enemy. Trace B3's "uses
 * Basic ATK, Skill, Ultimate or Follow-Up ATK": a character's Basic / Skill / Ultimate whether it attacks or not, or any non-summon
 * Follow-Up ATK that attacks (the script: `OnAfterSkillUse`, and `OnAfterAttack` of an Insert). CRIT DMG buffs are one per ally, 3 of
 * that ally's turns, counted at their end, the turn they are gained in not counted. IN-GAME CHECK: the countdown, and E4's.
 *
 * Certified Banger lasts 3 turns (Talent: +1). IN-GAME CHECK: the 20 he starts the battle with too (read as yes: the script modifies
 * every Certified Banger added to him).
 *
 * Trace B2 with no other Elation character: each teammate attack gives 2 Certified Banger, 1 Punchline and Aha +25 SPD until the end
 * of the next Aha Instant (uncapped). Aeon ★ Aha as the only other one does the same once the path is ascended, and the Innate Trace
 * adds +15% / +25% team SPD on the timeline and 1 / 2 more Fervor and Punchline per teammate attack (script 151329's params).
 *
 * NOT MODELLED
 * - "Considered as launching a Follow-Up ATK" (solo Elation): the damage gets Fribbels' Follow-Up tag, but the action stays of kind
 *   'elationSkill', so listeners for Follow-Ups do not see it (design question).
 * - The Technique's 100% ATK hit and its toughness (technique damage stays out). Its 2 Fervor and 20 Certified Banger are given.
 * - The Ascension's team SPD on memosprites.
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ELATION_ENERGY = 5
const SKILL_PUNCHLINE = 4
const SKILL_FERVOR = 4
const ULT_PUNCHLINE = 6
const ULT_FERVOR = 8
const ULT_SPD_TURNS = 4
const TALENT_THRESHOLD = 10
const FERVOR_CAP = 30
const E2_FERVOR_CAP = 50
const E2_FERVOR = 4
const TALENT_PUNCHLINE = 20
const TEAMMATE_FERVOR = 1
const TEAMMATE_PUNCHLINE = 1
const BANGER_TURNS = 3
const SOLO_BANGER = 2
const SOLO_PUNCHLINE = 1
const SOLO_AHA_SPD = 25
const AHA_ID = '1511'
/** By ascension level. */
const ASCEND_SPD: Record<number, number> = { 1: 0.15, 2: 0.25 }
const ASCEND_EXTRA: Record<number, number> = { 1: 1, 2: 2 }
const B2_TEAM_ELATION = 0.2
const B2_SELF_ELATION = 0.8
const B3_SELF_CD = 0.48
const B3_FERVOR = 2
const B3_MAX_TRIGGERS = 6
const B3_TURNS = 3
const E4_TURNS = 3
const E6_USES = 2
const BOUNCES = 10
const TECHNIQUE_FERVOR = 2
const TECHNIQUE_BANGER = 20

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_CHEERS_AOE = 30
const TOUGHNESS_CHEERS_BOUNCE = 10
const TOUGHNESS_ALL_IN_AOE = 60
const TOUGHNESS_ALL_IN_BOUNCE = 15

const EPS = 1e-9

export const SPD_MODIFIER = 'aventurineWaveflair.ult_spd'
export const CD_MODIFIER = 'aventurineWaveflair.team_crit_dmg'
export const E4_MODIFIER = 'aventurineWaveflair.e4_def_ignore'
export const ASCEND_SPD_MODIFIER = 'aventurineWaveflair.ascension_spd'

/** Ability multiples by eidolon (E3: Skill, Talent, Elation Skills; E5: Ultimate, Basic ATK, Elation Skills). */
export function aventurineWaveflairScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  const elation = (l3 ? 1 : 0) + (l5 ? 1 : 0)
  return {
    basic: l5 ? 1.1 : 1.0,
    skill: l3 ? 2.64 : 2.4,
    ult: l5 ? 4.32 : 4.0,
    ultSpd: l5 ? 0.336 : 0.3,
    skillElation: l3 ? 0.44 : 0.4,
    ultElation: l3 ? 0.792 : 0.72,
    elationAoe: [0.6, 0.63, 0.66][elation]!,
    elationBounce: [0.18, 0.189, 0.198][elation]!,
    fervorBounce: [0.21, 0.2205, 0.231][elation]!,
  }
}

export const AventurineWaveflair: Kit = {
  characterId: '1513',
  path: 'Elation',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, elation } = battle
    const me = self.key
    const e = self.eidolon
    const modifiers = timeline.modifiers
    const lv = levelsOf(self)
    const max = aventurineWaveflairScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '151301', 0),
      skill: max.skill * lv.ratio('skill', '151302', 0),
      ult: max.ult * lv.ratio('ult', '151303', 0),
      ultSpd: max.ultSpd * lv.ratio('ult', '151303', 3),
      skillElation: max.skillElation * lv.ratio('talent', '151304', 1),
      ultElation: max.ultElation * lv.ratio('talent', '151304', 2),
      cheersAoe: max.elationAoe * lv.ratio('elation', '151320', 0),
      cheersBounce: max.elationBounce * lv.ratio('elation', '151320', 2),
      allInAoe: max.elationAoe * lv.ratio('elation', '151321', 0),
      allInBounce: max.elationBounce * lv.ratio('elation', '151321', 3),
      fervorBounce: max.fervorBounce * lv.ratio('elation', '151321', 1),
    }
    const fervorCap = e >= 2 ? E2_FERVOR_CAP : FERVOR_CAP

    let fervor = 0
    /** E1: the floor(Fervor / 10) the Talent last triggered at. */
    let triggerLayer = 0
    /** Without E1: the Talent has triggered and the Fervor was not consumed since. */
    let triggered = false
    /** Talent uses waiting for the action in progress to finish. */
    let pending = 0
    /** The next Elation Skill in an Aha Instant is "All In!". */
    let upgraded = false
    let elationUses = 0
    let cdTriggers = 0
    let inInstant = false
    /** Set around the Talent's own use of the Elation Skill. */
    let fromTalent = false
    let usingAllIn = false
    let ahaBonus = 0
    let depth = 0
    let running = false
    let flushing = false

    const downed = () => party.get(me).downed
    const banger = () => elation.certifiedBanger(me)
    const others = () => battle.members.filter((m) => m.key !== me && m.kit.path === 'Elation')
    const ahaOnly = () => {
      const o = others()
      return o.length === 1 && o[0]!.kit.characterId === AHA_ID
    }
    const ascended = () => (ahaOnly() ? elation.ascension?.level : undefined)
    const soloTrace = () => lv.major(2) && (others().length === 0 || ascended() !== undefined)
    const fullyUpgraded = () => e >= 6 && elationUses >= E6_USES

    elation.setBangerTurns(me, BANGER_TURNS)

    const addFervor = (n: number) => {
      if (downed()) return
      fervor = Math.min(fervorCap, fervor + n)
      if (e >= 1) {
        const layer = Math.floor(fervor / TALENT_THRESHOLD)
        if (layer >= 1 && layer !== triggerLayer) {
          triggerLayer = layer
          pending++
        }
      } else if (fervor >= TALENT_THRESHOLD && !triggered) {
        triggered = true
        pending++
      }
    }

    // ---------------------------------------------------------------- Talent's inserted Elation Skill

    /** The Talent's use is inserted: after the action that filled the count, not inside it. */
    const flush = () => {
      if (!running || flushing || depth > 0) return
      flushing = true
      try {
        for (let n = 0; pending > 0 && !downed(); n++) {
          if (n >= 50) throw new Error(`${me}: the Talent used the Elation Skill 50 times in a row`)
          pending--
          fromTalent = true
          elation.useElationSkill(me, TALENT_PUNCHLINE)
        }
      } finally {
        flushing = false
      }
    }

    // ---------------------------------------------------------------- what teammates do

    const onTeammate = (action: EngineEvents['actionUsed']) => {
      if (downed() || action.actor === me || action.owner === me || action.summon !== undefined) return
      if (action.kind === 'trigger' || !battle.isAlly(action.actor)) return
      const attacked = action.enemiesHit.length > 0

      // Talent, then B2 (the script's `OnAfterAttack`), then B3 (`OnAfterSkillUse`).
      if (attacked) {
        const level = ascended()
        const extra = level === undefined ? 0 : ASCEND_EXTRA[level]!
        addFervor(TEAMMATE_FERVOR + extra)
        elation.gainPunchline(TEAMMATE_PUNCHLINE + extra, me)
        if (soloTrace()) {
          elation.gainCertifiedBanger(me, SOLO_BANGER)
          elation.gainPunchline(SOLO_PUNCHLINE, me)
          ahaBonus += SOLO_AHA_SPD
          elation.setAhaSpdBonus(me, ahaBonus)
        }
      }

      const byCharacter = action.owner === undefined && (action.kind === 'basic' || action.kind === 'skill' || action.kind === 'ultimate')
      if (lv.major(3) && (byCharacter || (action.kind === 'followUp' && attacked)) && cdTriggers < B3_MAX_TRIGGERS) {
        cdTriggers++
        for (const m of battle.members) {
          if (party.get(m.key).downed) continue
          modifiers.apply({ id: CD_MODIFIER, target: m.key, source: me, duration: { turns: B3_TURNS, tick: 'turnEnd' } })
        }
        addFervor(B3_FERVOR)
      }
    }

    timeline.bus.on('actionStarted', () => { depth++ })
    timeline.bus.on('actionUsed', () => { depth-- }, { priority: 10 })
    timeline.bus.on('actionUsed', onTeammate)
    timeline.bus.on('actionUsed', () => flush(), { priority: -10 })
    timeline.bus.on('turnStart', () => flush())
    timeline.bus.on('turnEnd', () => flush())
    timeline.bus.on('ahaInstantStart', () => { inInstant = true })
    timeline.bus.on('ahaInstantEnd', () => {
      inInstant = false
      if (ahaBonus > 0) {
        ahaBonus = 0
        elation.setAhaSpdBonus(me, 0)
      }
      flush()
    })

    // Innate Trace: team SPD while Aeon ★ Aha is the only other Elation character and the path is ascended.
    const syncAscensionSpd = () => {
      const level = downed() ? undefined : ascended()
      for (const m of battle.members) {
        if (level === undefined) modifiers.remove(m.key, ASCEND_SPD_MODIFIER)
        else modifiers.apply({ id: ASCEND_SPD_MODIFIER, target: m.key, source: me, spdPct: ASCEND_SPD[level]! })
      }
    }
    timeline.bus.on('ascensionChanged', syncAscensionSpd)
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) syncAscensionSpd()
    })

    // ---------------------------------------------------------------- abilities

    const attack = (ability: string, parts: HitPart[]) => battle.attack({ attacker: me, ability, parts })

    const basic = () => {
      battle.gainSkillPoints(1)
      party.gainEnergy(me, BASIC_ENERGY)
      attack('BASIC', [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }])
    }

    const skill = () => {
      battle.spendSkillPoints(1)
      party.gainEnergy(me, SKILL_ENERGY)
      cdTriggers = 0
      if (e >= 4) {
        for (const m of battle.members) {
          if (party.get(m.key).downed) continue
          modifiers.apply({ id: E4_MODIFIER, target: m.key, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
        }
      }
      const parts: HitPart[] = [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }]
      if (banger() > 0) parts.push({ shape: 'aoe', scaling: s.skillElation, hit: 1 })
      attack('SKILL', parts)
      elation.gainPunchline(SKILL_PUNCHLINE, me)
      addFervor(SKILL_FERVOR)
    }

    const ultimate = () => {
      party.setEnergy(me, 0)
      party.gainEnergy(me, ULT_ENERGY)
      const parts: HitPart[] = [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }]
      if (banger() > 0) parts.push({ shape: 'aoe', scaling: s.ultElation, hit: 1 })
      attack('ULT', parts)
      modifiers.apply({ id: SPD_MODIFIER, target: me, source: me, spdPct: s.ultSpd, duration: { turns: ULT_SPD_TURNS, tick: 'turnEnd' } })
      elation.gainPunchline(ULT_PUNCHLINE, me)
      addFervor(ULT_FERVOR)
    }

    const elationSkill = (use: ElationSkillUse) => {
      const talent = fromTalent
      fromTalent = false
      const allIn = fullyUpgraded() || (upgraded && use.instant)
      battle.performAction(me, allIn ? 'all_in' : 'cheers', 'elationSkill', () => {
        let parts: HitPart[]
        if (allIn) {
          const held = fervor
          if (e < 6 || inInstant) triggerLayer = 0
          // E6: outside an Aha Instant nothing is consumed once every Elation Skill is "All In!".
          if (inInstant || !fullyUpgraded()) {
            fervor = 0
            triggered = false
          }
          parts = [{ shape: 'aoe', scaling: s.allInAoe * 0.2, hit: 0, toughness: TOUGHNESS_ALL_IN_AOE * 0.2 }]
          parts.push({ shape: 'bounce', scaling: s.allInBounce, hits: BOUNCES, hit: 0, toughness: TOUGHNESS_ALL_IN_BOUNCE })
          if (held > 0) parts.push({ shape: 'bounce', scaling: s.fervorBounce, hits: held, hit: 0 })
          parts.push({
            shape: 'aoe',
            scaling: s.allInAoe * 0.8,
            hit: 0,
            toughness: TOUGHNESS_ALL_IN_AOE * 0.8,
            toughnessHits: [0.25, 0.25, 0.25, 0.25],
          })
        } else {
          const half = { shape: 'aoe', scaling: s.cheersAoe / 2, hit: 0, toughness: TOUGHNESS_CHEERS_AOE / 2 } as const
          parts = [half, { shape: 'bounce', scaling: s.cheersBounce, hits: BOUNCES, hit: 0, toughness: TOUGHNESS_CHEERS_BOUNCE }, half]
        }
        party.gainEnergy(me, ELATION_ENERGY)
        usingAllIn = allIn
        try {
          attack('ELATION_SKILL', parts)
        } finally {
          usingAllIn = false
        }
        // "All In!" takes the mark off in an Instant; a Talent use leaves it when it finishes.
        if (allIn && inInstant) upgraded = false
        if (talent) upgraded = true
        elationUses++
        if (e >= 2) addFervor(E2_FERVOR)
      })
    }

    /** The Fribbels switches for what the attacker holds. */
    const buffsOn = (unit: string): ConditionalValues => ({
      traceCdBuff: modifiers.has(unit, CD_MODIFIER),
      e4DefPen: modifiers.has(unit, E4_MODIFIER),
    })

    /** Fribbels adds Trace B2's +20% to everyone whenever another Elation character is in the team. */
    const teamElationOff = (): InjectedBuff[] =>
      others().length > 0 && (!lv.major(2) || downed())
        ? [{ stat: 'ELATION', value: -B2_TEAM_ELATION, target: 'team', label: 'Aventurine Waveflair trace B2 off' }]
        : []

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(me, 'basic', 'basic', basic) },
        skill: { kind: 'skill', canUse: () => battle.skillPoints >= 1 - EPS, use: () => battle.performAction(me, 'skill', 'skill', skill) },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () => battle.performAction(me, 'ultimate', 'ultimate', ultimate),
        },
      },

      quantities: {
        fervor: () => fervor,
        certified_banger: banger,
        next_all_in: () => upgraded || fullyUpgraded(),
        cd_triggers: () => cdTriggers,
        ult_spd: () => modifiers.has(me, SPD_MODIFIER),
      },

      elationSkill: { order: PARTICIPANT_IDS['1513']!, use: elationSkill },

      attackerState: () => {
        const spdUp = modifiers.has(me, SPD_MODIFIER)
        const injected: InjectedBuff[] = [...teamElationOff()]
        if (spdUp) injected.push(...levelBuff('SPD_PERCENT', s.ultSpd - max.ultSpd, 'self', 'Aventurine Waveflair Ultimate SPD'))
        if (others().length > 0 && !lv.major(2)) {
          injected.push({ stat: 'ELATION', value: -B2_SELF_ELATION, target: 'self', label: 'Aventurine Waveflair trace B2 locked' })
        }
        if (!lv.major(3)) injected.push({ stat: 'CRIT_DMG', value: -B3_SELF_CD, target: 'self', label: 'Aventurine Waveflair trace B3 locked' })
        const points = banger()
        return {
          characterConditionals: {
            ultSpdBuff: spdUp,
            certifiedBanger: points > 0,
            certifiedBangerStacks: points,
            // Only an Elation Skill's hit reads it.
            punchlineStacks: elation.accounted ?? elation.punchline,
            enhancedElationSkill: usingAllIn,
            fervorStacks: fervor,
            spdElationConversion: lv.major(1),
            e1ResPen: true,
            e6Merrymaking: true,
            ...buffsOn(me),
          },
          injectedBuffs: injected,
        }
      },

      teammateState: (attacker) => ({
        characterConditionals: buffsOn(attacker.key),
        injectedBuffs: teamElationOff(),
      }),

      onBattleStart: ({ techniques }) => {
        if (techniques) {
          elation.gainCertifiedBanger(me, TECHNIQUE_BANGER)
          addFervor(TECHNIQUE_FERVOR)
        }
        syncAscensionSpd()
        running = true
      },
    }
  },
}
