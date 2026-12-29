import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { AttackerState, Kit, KitInstance, TeammateState } from './kit'

/**
 * Bronya (1101), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1101`) and the ability script
 * (`ability-script.mjs 1101`, Avatar_Bronya_00). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1100/Bronya.ts.
 * Harmony, Wind, 120 energy.
 *
 * - Basic ATK: +20 energy, +1 Skill Point, 100% ATK Wind (110% at E5), toughness 30. After it her next action is advanced 30%
 *   (33% at E3): the Talent.
 * - Skill (one ally, herself allowed): -1 Skill Point, +30 energy. The ally acts at once (not when it is herself) and deals 66% more
 *   DMG (72.6% at E5) for 1 turn (2 at E6). The duration has no `LifeStepImmediately` in the script, so on herself it is not counted
 *   down by the turn that casts it.
 * - Ultimate: 120 energy, then +5. All allies' ATK +55% (59.4% at E3) and CRIT DMG + 16% of Bronya's CRIT DMG + 20% (16.8%, 21.6%)
 *   for 2 turns. Script: her CRIT DMG is read when the Ultimate is used (`CriticalDamageBase`) and kept, without what an earlier
 *   Ultimate of hers converted; the duration counts the turn it is applied in (`LifeStepImmediately`).
 * - Traces: Command (B1) Basic ATK CRIT Rate 100%; Battlefield (B2) all allies' DEF +20% for 2 turns at the start; Military Might
 *   (B3) all allies +10% DMG while she is on the field.
 * - E1: a Skill has a 50% fixed chance to recover 1 Skill Point, then a 1-turn cooldown. Expected value: it gives 0.5 times the
 *   chance she is off cooldown, and the cooldown (which runs through her next turn) starts with that same chance.
 * - E2: the Skill's target gets SPD +30% for 1 turn after it next takes an action (script: `OnAfterSkillUse`, so an Ultimate counts).
 *   Used on herself, the Skill is that action.
 * - E4: after another ally character uses a Basic ATK on a Wind-weak enemy, a Follow-Up ATK for 80% of her Basic ATK's multiple,
 *   toughness 30, +5 energy (the Talent's line in the text). Once per turn of HERS (the script keeps one flag on her and refills it
 *   in her own turn's end phase), only during an ally's turn that is not hers. A Basic ATK that hits one enemy takes the Follow-Up;
 *   one that hits several sends it to a random Wind-weak enemy (split evenly: every enemy has the same weaknesses here).
 * - Technique (only with techniques on): all allies' ATK +15% for 2 turns at the start.
 *
 * Pricing. Basic ATK is Fribbels' BASIC hit 0, the Follow-Up its FUA hit 0 (there only from E4). Teammates get Fribbels' switches
 * from the live state. For herself Fribbels' `ultBuff` stays off, because it converts her live CRIT DMG; her ATK and the kept CRIT
 * DMG are injected instead. Levels below maximum are injected as differences (K15a). Toughness: the text's internal units.
 *
 * IN-GAME CHECK: whether E2's SPD waits for a turn action or an Ultimate already triggers it (read as the Ultimate does: the script).
 * IN-GAME CHECK: E4 once per Bronya turn (script), not once per turn of whoever attacks.
 *
 * NOT MODELLED:
 * - The Skill's dispel (nothing puts a debuff on an ally here).
 * - The B2 DEF boost against enemy damage (it reaches pricing only, for DEF scalers).
 * - If she holds another character's converted CRIT DMG buff (Sunday, Sparkle) when she uses her Ultimate, it is counted in her
 *   CRIT DMG reading; the game's `CriticalDamageBase` probably leaves it out.
 * - A memosprite does not set off E4 and does not get the Skill's advance.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 5
const TOUGHNESS_BASIC = 30
const ULT_TURNS = 2
const SKILL_TURNS = 1
const START_TURNS = 2
const E1_CHANCE = 0.5
const E2_SPD = 0.3
const E4_SHARE = 0.8
const BASIC_CRIT_RATE = 1
/** Fribbels' slider for the teammate CRIT DMG stops at 400%; anything above is injected. */
const CD_SLIDER_MAX = 4

export const BRONYA_SKILL = 'bronya.redeployment'
export const BRONYA_ULT = 'bronya.belobog_march'
export const BRONYA_E2 = 'bronya.quick_march'
export const BRONYA_DEF = 'bronya.battlefield'
export const BRONYA_TECHNIQUE = 'bronya.banner_of_command'

/** Numbers by eidolon, from the in-game Lv10 / Lv12 lines. E3: Ultimate and Talent; E5: Skill and Basic ATK. */
export function bronyaScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e5 ? 1.1 : 1.0,
    skillDmg: e5 ? 0.726 : 0.66,
    ultAtk: e3 ? 0.594 : 0.55,
    ultShare: e3 ? 0.168 : 0.16,
    ultFlat: e3 ? 0.216 : 0.2,
    talentAdvance: e3 ? 0.33 : 0.3,
  }
}

export const Bronya: Kit = {
  characterId: '1101',
  path: 'Harmony',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = bronyaScalings(e)
    const basicScaling = s.basic * lv.ratio('basic', '110101', 0)
    const skillDelta = lv.delta('skill', '110102', 0)
    const atkDelta = lv.delta('ult', '110103', 0)
    const shareDelta = lv.delta('ult', '110103', 1)
    const flatDelta = lv.delta('ult', '110103', 2)
    const share = s.ultShare + shareDelta
    const flat = s.ultFlat + flatDelta
    const atk = s.ultAtk + atkDelta
    const advance = s.talentAdvance + lv.delta('talent', '110104', 0)
    const windWeak = () => battle.weaknesses === 'all' || battle.weaknesses.includes('Wind')

    /** Her CRIT DMG as it was when each ally's Ultimate buff was applied. */
    const heldCd = new Map<string, number>()
    /** The allies whose next action gives them E2's SPD. */
    const waitingForAction = new Set<string>()
    /** E1: probability the cooldown is on in her current turn, and that it started in this turn. */
    let e1Blocked = 0
    let e1Started = 0
    let e4Ready = true

    const alive = () => !party.get(me).downed
    const characters = () => battle.members.map((m) => m.key).filter((k) => !party.get(k).downed)
    const boostCd = (who: string) => (modifiers.has(who, BRONYA_ULT) ? share * heldCd.get(who)! + flat : 0)

    const giveStart = (id: string) => {
      for (const ally of characters()) modifiers.apply({ id, target: ally, source: me, duration: { turns: START_TURNS, tick: 'turnEnd' } })
    }

    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit !== me) return
      // A cooldown started in this turn runs through the next one; an older one ends here.
      e1Blocked = e1Started
      e1Started = 0
      e4Ready = true
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      waitingForAction.delete(unit)
    })

    timeline.bus.on('actionUsed', ({ actor, kind, summon }) => {
      if (summon !== undefined || kind === 'followUp' || kind === 'trigger' || !waitingForAction.delete(actor)) return
      modifiers.apply({ id: BRONYA_E2, target: actor, source: me, spdPct: E2_SPD, duration: { turns: 1, tick: 'turnEnd' } })
    })

    const followUp = (action: EngineEvents['actionUsed']) => {
      const hit: UnitId[] = action.enemiesHit
      const targets = hit.length === 1 ? hit : battle.enemies.ids
      battle.performAction(me, 'follow_up', 'followUp', () => {
        party.gainEnergy(me, FUA_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: targets.map((target) => ({
            shape: 'single' as const,
            target,
            scaling: (E4_SHARE * basicScaling) / targets.length,
            hit: 0,
            toughness: TOUGHNESS_BASIC / targets.length,
            ...(targets.length > 1 && { random: { hits: 1, chance: 1 / targets.length, group: 'bronya.e4' } }),
          })),
        })
      })
    }

    if (e >= 4) {
      timeline.bus.on('actionUsed', (action) => {
        if (action.kind !== 'basic' || action.actor === me || !battle.isCharacter(action.actor)) return
        const turn = timeline.activeTurn
        if (!e4Ready || !alive() || !windWeak() || !turn || turn.unit === me || !battle.isAlly(turn.unit)) return
        if (action.enemiesHit.length === 0) return
        e4Ready = false
        followUp(action)
      })
    }

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new PolicyError(`${me}'s Skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new PolicyError(`${me}'s Skill target "${target}" is not an ally character`)
      if (party.get(target).downed) throw new PolicyError(`${me}'s Skill target "${target}" is downed`)
      return target
    }

    const switches = (who: string) => ({
      teamDmgBuff: lv.major(3) && alive(),
      skillBuff: modifiers.has(who, BRONYA_SKILL),
      battleStartDefBuff: modifiers.has(who, BRONYA_DEF),
      techniqueBuff: modifiers.has(who, BRONYA_TECHNIQUE),
      e2SkillSpdBuff: modifiers.has(who, BRONYA_E2),
    })

    const skillBuffs = (who: string, target: 'self' | 'team'): InjectedBuff[] =>
      modifiers.has(who, BRONYA_SKILL) ? levelBuff('DMG_PERCENT', skillDelta, target, 'Bronya Skill DMG') : []

    const cdBuffs = (value: number, target: 'self' | 'team'): InjectedBuff[] => [
      ...levelBuff('CRIT_DMG', value, target, 'Bronya Ultimate CRIT DMG'),
      ...levelBuff('UNCONVERTIBLE_CRIT_DMG', value, target, 'Bronya Ultimate CRIT DMG'),
    ]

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
                parts: [{ shape: 'single', scaling: basicScaling, hit: 0, toughness: TOUGHNESS_BASIC }],
              })
              timeline.advance(me, advance)
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const ally = checkTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              if (e >= 1) {
                const chance = E1_CHANCE * Math.max(0, 1 - e1Blocked - e1Started)
                e1Started += chance
                if (chance > 0) battle.gainSkillPoints(chance, me)
              }
              modifiers.apply({
                id: BRONYA_SKILL,
                target: ally,
                source: me,
                duration: { turns: SKILL_TURNS + (e >= 6 ? 1 : 0), tick: 'turnEnd' },
              })
              if (e >= 2) waitingForAction.add(ally)
              if (ally !== me) timeline.advance(ally, 1)
            })
          },
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              const cd = battle.combatStats(me).CD - boostCd(me)
              for (const ally of characters()) {
                heldCd.set(ally, cd)
                modifiers.apply({
                  id: BRONYA_ULT,
                  target: ally,
                  source: me,
                  duration: { turns: ULT_TURNS, tick: 'turnEnd', countApplicationTurn: true },
                })
              }
            }),
        },
      },

      quantities: {
        ultimate_turns_left: () => modifiers.get(me, BRONYA_ULT)?.turnsLeft ?? 0,
        follow_up_ready: () => e >= 4 && e4Ready,
      },

      attackerState: (): AttackerState => {
        const ulted = modifiers.has(me, BRONYA_ULT)
        const injected: InjectedBuff[] = [
          ...skillBuffs(me, 'self'),
          ...(ulted ? [{ stat: 'ATK_PERCENT' as const, value: atk, target: 'self' as const, label: 'Bronya Ultimate ATK' }] : []),
          ...cdBuffs(boostCd(me), 'self'),
          // Fribbels gives the Basic ATK its 100% CRIT Rate whether or not the trace is unlocked.
          ...(lv.major(1)
            ? []
            : [{ stat: 'CRIT_RATE' as const, value: -BASIC_CRIT_RATE, target: 'self' as const, abilityKind: 'BASIC', label: 'Bronya B1 locked' }]),
        ]
        return {
          characterConditionals: { ...switches(me), ultBuff: false },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const who = attacker.key
        const ulted = modifiers.has(who, BRONYA_ULT)
        const cd = ulted ? heldCd.get(who)! : 0
        const shown = Math.min(CD_SLIDER_MAX, cd)
        const injected: InjectedBuff[] = [
          ...skillBuffs(who, 'team'),
          ...(ulted ? levelBuff('ATK_PERCENT', atkDelta, 'team', 'Bronya Ultimate ATK') : []),
          ...(ulted ? cdBuffs(shareDelta * cd + flatDelta + s.ultShare * (cd - shown), 'team') : []),
        ]
        return {
          characterConditionals: { ...switches(who), ultBuff: ulted, teammateCDValue: shown },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      onBattleStart: ({ techniques }) => {
        if (lv.major(2)) giveStart(BRONYA_DEF)
        if (techniques) giveStart(BRONYA_TECHNIQUE)
      },
    }
  },
}
