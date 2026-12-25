import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Yukong (1207), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1207`) and the ability script
 * (`ability-script.mjs 1207`, Avatar_Yukong_00). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1200/Yukong.ts.
 * Harmony, Imaginary, 130 energy.
 *
 * - Basic ATK: +20 energy, +1 Skill Point, 100% ATK (110% at E3), toughness 30. Talent: it deals 80% ATK more (88% at E5) and twice the
 *   toughness (three hits, 20 / 20 / 60%), then cools down for 1 turn, so it is up again on the second turn after.
 * - Skill: -1 Skill Point, +30 energy. 2 stacks of "Roaring Bowstrings" (the most there can be). While any are left, all allies' ATK
 *   +80% (88% at E3). Every ally turn that ends, hers and a memosprite's too, takes 1 stack, except her turn that used the Skill.
 * - Ultimate: 130 energy, then +5. 380% ATK (410.4% at E5) on one enemy, toughness 90. With Roaring Bowstrings up, all allies' CRIT
 *   Rate +28% (29.4%) and CRIT DMG +65% (70.2%), this attack included, for as long as the stacks last.
 * - Traces: Bowmaster (B2) all allies' Imaginary DMG +12% while she is on the field; Majestas (B3) with stacks up, 2 energy each time
 *   an ally takes an action (Basic ATK, Skill or Ultimate; `OnAfterSkillUse`, raised by Energy Regeneration Rate), hers included.
 * - E1: all allies' SPD +10% for 2 turns at the start. E2: each ally whose energy is full gives her 5 energy, once; the count resets
 *   at her Ultimate. E3: Skill +2, Basic ATK +1. E4: with stacks up she deals 30% more DMG. E5: Ultimate +2, Talent +2. E6: her
 *   Ultimate first gives 1 stack, so it always has the CRIT buff.
 * - Technique (only with techniques on): 2 stacks at the start of battle.
 *
 * Pricing. Fribbels' BASIC hit always holds the Talent's extra, so a Basic ATK without it is priced per 100% with the smaller multiple.
 * The Ultimate is its ULT hit 0. Everything else is Fribbels' switches from the live state, with level differences injected (K15a).
 * Text and Fribbels differ: Fribbels raises the Ultimate's CRIT Rate and CRIT DMG with the SKILL's level (E3), the text with the
 * Ultimate's (E5). The text wins: at E3 and E4 the difference is taken back out.
 *
 * IN-GAME CHECK: whether the CRIT buff of the Ultimate survives a Skill used while it is up (read as yes).
 * IN-GAME CHECK: E6 at 0 stacks on her own turn: whether that turn's end takes the new stack (read as yes: the text; the script
 * (`MDF_FromUltraMark`) looks as if it may keep it).
 * IN-GAME CHECK: whether an ally's Follow-Up ATK is "taking action" for B3 (read as no, as Bronya's E2).
 * IN-GAME CHECK: whether her Skill used with stacks already up still keeps them at that turn's end (read as yes: the text; the script
 * could be read either way).
 *
 * NOT MODELLED:
 * - Archerion (B1: resisting a debuff): nothing puts a debuff on an ally here.
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const B3_ENERGY = 2
const E2_ENERGY = 5
const MAX_STACKS = 2
const COOLDOWN_TURNS = 1
const E1_SPD = 0.1
const E1_TURNS = 2
const TOUGHNESS_BASIC = 30
const TOUGHNESS_ENHANCED = 60
const TOUGHNESS_ULT = 90
/** The Ultimate's CRIT values Fribbels applies from E3: its Lv12 row, which the game only reaches at E5. */
const FRIBBELS_E3_ULT_CR = 0.294
const FRIBBELS_E3_ULT_CD = 0.702

export const YUKONG_BOWSTRINGS = 'yukong.roaring_bowstrings'
export const YUKONG_COOLDOWN = 'yukong.talent_cooldown'
export const YUKONG_E1_SPD = 'yukong.aerial_marshal'

/** Numbers by eidolon, from the in-game Lv10 / Lv12 lines. E3: Skill and Basic ATK; E5: Ultimate and Talent. */
export function yukongScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1.0,
    skillAtk: e3 ? 0.88 : 0.8,
    ult: e5 ? 4.104 : 3.8,
    ultCr: e5 ? 0.294 : 0.28,
    ultCd: e5 ? 0.702 : 0.65,
    talent: e5 ? 0.88 : 0.8,
  }
}

export const Yukong: Kit = {
  characterId: '1207',
  path: 'Harmony',
  element: 'Imaginary',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = yukongScalings(e)
    const basicScaling = s.basic * lv.ratio('basic', '120701', 0)
    const talentScaling = s.talent * lv.ratio('talent', '120704', 0)
    const ultScaling = s.ult * lv.ratio('ult', '120703', 0)
    const atkDelta = lv.delta('skill', '120702', 1)
    // What to add to Fribbels' value to get the member's own: its Ultimate level, and Fribbels' E3 step.
    const crDelta = s.ultCr + lv.delta('ult', '120703', 1) - (e >= 3 ? FRIBBELS_E3_ULT_CR : s.ultCr)
    const cdDelta = s.ultCd + lv.delta('ult', '120703', 2) - (e >= 3 ? FRIBBELS_E3_ULT_CD : s.ultCd)

    let stacks = 0
    let critBuff = false
    /** The serial of her turn that used the Skill. */
    let skillTurn: number | undefined
    /** E2: allies whose full energy has already paid. */
    const paid = new Set<string>()

    const alive = () => !party.get(me).downed
    const active = () => stacks > 0 && alive()

    const setStacks = (value: number) => {
      stacks = Math.max(0, Math.min(MAX_STACKS, value))
      if (stacks === 0) {
        critBuff = false
        modifiers.remove(me, YUKONG_BOWSTRINGS)
      } else {
        modifiers.apply({ id: YUKONG_BOWSTRINGS, target: me, source: me, stacks })
      }
    }

    timeline.bus.on('turnEnd', (turn) => {
      if (stacks === 0 || !battle.isAlly(turn.unit) || turn.serial === skillTurn) return
      setStacks(stacks - 1)
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) setStacks(0)
    })

    timeline.bus.on('actionUsed', ({ actor, kind, summon }) => {
      if (!lv.major(3) || !active() || summon !== undefined || kind === 'trigger' || kind === 'followUp' || !battle.isAlly(actor)) return
      party.gainEnergy(me, B3_ENERGY)
    })

    const checkFull = (unit: UnitId) => {
      if (e < 2 || !alive() || paid.has(unit) || !battle.isCharacter(unit)) return
      const { energy, maxEnergy } = party.get(unit)
      if (!(maxEnergy > 0) || energy < maxEnergy) return
      paid.add(unit)
      party.gainEnergy(me, E2_ENERGY)
    }
    timeline.bus.on('energyGained', ({ unit }) => checkFull(unit))
    timeline.bus.on('energyOverflowed', ({ unit }) => checkFull(unit))

    const bowstringBuffs = (target: 'self' | 'team'): InjectedBuff[] => [
      ...(active() ? levelBuff('ATK_PERCENT', atkDelta, target, 'Yukong Roaring Bowstrings ATK') : []),
      ...(active() && critBuff ? levelBuff('CRIT_RATE', crDelta, target, 'Yukong Ultimate CRIT Rate') : []),
      ...(active() && critBuff ? levelBuff('CRIT_DMG', cdDelta, target, 'Yukong Ultimate CRIT DMG') : []),
    ]

    const switches = (who: string) => ({
      teamImaginaryDmgBoost: lv.major(2) && alive(),
      roaringBowstringsActive: active(),
      ultBuff: active() && critBuff,
      initialSpeedBuff: e >= 1 && modifiers.has(who, YUKONG_E1_SPD),
    })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              const enhanced = !modifiers.has(me, YUKONG_COOLDOWN)
              if (enhanced) modifiers.apply({ id: YUKONG_COOLDOWN, target: me, source: me, duration: { turns: COOLDOWN_TURNS, tick: 'turnEnd' } })
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [
                  enhanced
                    ? { shape: 'single', scaling: basicScaling + talentScaling, hit: 0, toughness: TOUGHNESS_ENHANCED, toughnessHits: [0.2, 0.2, 0.6] }
                    : { shape: 'single', scaling: basicScaling, hit: 0, toughness: TOUGHNESS_BASIC },
                ],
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
              skillTurn = timeline.activeTurn?.serial
              setStacks(MAX_STACKS)
            }),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              if (e >= 6) setStacks(stacks + 1)
              if (stacks > 0) critBuff = true
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'single', scaling: ultScaling, hit: 0, toughness: TOUGHNESS_ULT }],
              })
              paid.clear()
            }),
        },
      },

      quantities: {
        roaring_bowstrings: () => stacks,
        talent_ready: () => !modifiers.has(me, YUKONG_COOLDOWN),
      },

      attackerState: () => {
        const injected = bowstringBuffs('self')
        return {
          characterConditionals: switches(me),
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const injected = bowstringBuffs('team')
        return {
          characterConditionals: switches(attacker.key),
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      onBattleStart: ({ techniques }) => {
        if (e >= 1) {
          for (const m of battle.members) {
            for (const unit of [m.key, ...battle.memospritesOf(m.key)]) {
              if (!timeline.has(unit)) continue
              modifiers.apply({ id: YUKONG_E1_SPD, target: unit, source: me, spdPct: E1_SPD, duration: { turns: E1_TURNS, tick: 'turnEnd' } })
            }
          }
        }
        if (techniques) setStacks(MAX_STACKS)
        for (const m of battle.members) checkFull(m.key)
      },
    }
  },
}
