import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { InjectedBuff } from '../kernel/types'
import type { AttackerState, Kit, KitInstance, TeammateState } from './kit'

/**
 * Sparkle, buffed version 1 ("Nova Flare", game id 1306, ability_version 1, Fribbels id 1306b1), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1306 --version 1`) and the ability script (`ability-script.mjs 1306 --version 1`,
 * Avatar_Advanced_Sparkle_00). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1300/SparkleB1.ts.
 * Harmony, Quantum, 110 energy. All traces are taken as unlocked unless the member's levels say otherwise.
 *
 * - Basic ATK: +20 energy, +1 Skill Point, 100% ATK (110% at E3), toughness 30. Trace Almanac (B1): +10 energy more.
 * - Skill (one ally, the policy rule's `target`, herself allowed): -1 Skill Point, +30 energy. The ally's CRIT DMG rises by
 *   24% of Sparkle's CRIT DMG + 45% (26.4% + 48.6% at E3; +30% of her CRIT DMG more at E6) for 2 of its turns, and its action is
 *   advanced 50% (not when she targets herself). Her CRIT DMG is read when the Skill is used and then kept: the script hands the
 *   value to the buff as it applies it and nothing refreshes it. Her own Skill buff on herself is left out of that reading.
 *   The advance moves the target only, not its summons or memosprites (the text and script name the ally).
 * - Ultimate: 110 energy, then +5. Recovers 6 Skill Points (7 at E4); what does not fit under the limit is recorded, up to 10,
 *   and whenever an ally character's turn ends below the limit, the record is used to fill it. Then every ally character
 *   (herself too) gets "Cipher" for 3 of its turns: each Talent stack gives it a further +6% DMG taken (6.48% at E5).
 * - Talent: the Skill Point limit is +2 higher (+3 at E4) while she is on the field. Every Skill Point an ally character consumes
 *   gives 1 stack of Figment (max 3), each +4% DMG taken by every enemy (4.4% at E5), for 2 of her turns. All stacks share one
 *   duration, which a new stack renews.
 * - Trace Artificial Flower (B2): an ally consuming 3 or more Skill Points within one turn makes her next Skill free. The count
 *   is kept per turn (reset at an ally character's turn start, checked and reset at every turn end) over all allies, as the script
 *   counts it. A free Skill consumes no point, so it gives no Figment and no count.
 * - Trace Nocturne (B3): every ally's ATK +45%; an ally holding the Skill's CRIT DMG boost gets +10% All-Type RES PEN.
 * - Trace Almanac (B1) also: she gets 1 energy when an ally holding the Skill's boost consumes Skill Points (once per consumption,
 *   not per point: the script adds 1 per change).
 * - E1: Cipher holders' ATK +40%; her SPD +15% for 2 turns at the start of battle and when using the Skill.
 * - E2: each Talent stack also reduces every enemy's DEF by 10%. It is applied as a debuff on every enemy (the script builds it on the
 *   game's DEF reduction template), listed in src/equipment/defDownStates.ts, but is not counted as something she "inflicted".
 * - E3: Skill +2, Basic ATK +1. E4: Ultimate +1 Skill Point, limit +1. E5: Ultimate +2, Talent +2.
 * - E6: the Skill's boost applies to every other ally with Cipher as well as the target; the Ultimate, when anyone holds the boost,
 *   gives it to every other ally with Cipher, with her CRIT DMG read at that moment and a full 2 turns.
 * - Technique (only with techniques on): 3 Skill Points and 20 energy at the start of battle.
 *
 * Pricing: her Basic ATK is Fribbels' BASIC hit 0. What she gives a teammate is Fribbels' teammate switches, each from the live
 * state (`skillBuffs` and `teammateCDValue` for a holder of the Skill's boost, `cipherBuff`, `talentStacks`, `teamAtkBuff`,
 * `e2DefPen`), plus the level differences as injected buffs (K15a). For herself Fribbels' `skillBuffs` stays off, because
 * its own conversion would read her live CRIT DMG; her own boost, when she targets herself, is injected from the kept value.
 *
 * IN-GAME CHECK: whether the Skill's CRIT DMG follows her CRIT DMG after it is cast (read as no: the script's value).
 * IN-GAME CHECK: whether E6's "teammates" includes Sparkle (read as no: the script's AllTeammate, with AllTeamMember used where she
 * is meant), and whether the boost the Ultimate spreads gets a fresh 2 turns (read as yes).
 * IN-GAME CHECK: whether E2's DEF reduction counts as a debuff on the enemy (read as yes).
 *
 * NOT MODELLED:
 * - A memosprite holds the Skill's boost only as far as Fribbels prices its owner's buffs; the B3 RES PEN is not limited to
 *   characters.
 * - The technique's Misdirect (not being detected) is outside the battle.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const BASIC_TRACE_ENERGY = 10
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const HOLDER_SPEND_ENERGY = 1
const TECHNIQUE_SKILL_POINTS = 3
const TECHNIQUE_ENERGY = 20

const SKILL_TURNS = 2
const CIPHER_TURNS = 3
const FIGMENT_TURNS = 2
const FIGMENT_MAX = 3
const SKILL_ADVANCE = 0.5
const FREE_SKILL_SPEND = 3
const RECORD_MAX = 10
const RES_PEN = 0.1
const E1_SPD = 0.15
const E1_SPD_TURNS = 2
const E6_CD_SHARE = 0.3
const TOUGHNESS_BASIC = 30

export const SPARKLE_SKILL = 'sparkle.skill_crit_dmg'
export const SPARKLE_CIPHER = 'sparkle.cipher'
export const SPARKLE_FIGMENT = 'sparkle.figment'
export const SPARKLE_E1_SPD = 'sparkle.e1_spd'
export const SPARKLE_E2_DEF = 'sparkle.e2_def_down'

/** Numbers by eidolon, from the in-game lines. E3: Skill and Basic ATK; E5: Ultimate and Talent. */
export function sparkleScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skillShare: eidolon >= 3 ? 0.264 : 0.24,
    skillFlat: eidolon >= 3 ? 0.486 : 0.45,
    cipherPerStack: eidolon >= 5 ? 0.0648 : 0.06,
    figmentPerStack: eidolon >= 5 ? 0.044 : 0.04,
    ultSkillPoints: eidolon >= 4 ? 7 : 6,
    maxSkillPointRaise: eidolon >= 4 ? 3 : 2,
  }
}

export const Sparkle: Kit = {
  characterId: '1306',
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [1],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = sparkleScalings(e)
    const shareDelta = lv.delta('skill', '1130602', 0)
    const flatDelta = lv.delta('skill', '1130602', 1)
    const cipherDelta = lv.delta('ult', '1130603', 2)
    const figmentDelta = lv.delta('talent', '1130604', 1)
    const share = s.skillShare + shareDelta + (e >= 6 ? E6_CD_SHARE : 0)
    const flat = s.skillFlat + flatDelta
    const raiseKey = `sparkle:${me}`

    /** Sparkle's CRIT DMG as it was when each holder's boost was applied. */
    const heldCd = new Map<string, number>()
    let record = 0
    let freeSkill = false
    /** Skill Points allies consumed in the turn being counted (trace B2). */
    let turnSpent = 0

    const alive = () => !party.get(me).downed
    const holds = (ally: string) => modifiers.has(ally, SPARKLE_SKILL)
    const cipher = (ally: string) => modifiers.has(ally, SPARKLE_CIPHER)
    const stacks = () => (alive() ? (modifiers.get(me, SPARKLE_FIGMENT)?.stacks ?? 0) : 0)
    const trace3 = () => lv.major(3)
    const ownBoost = () => (holds(me) ? flat + share * (heldCd.get(me) ?? 0) : 0)
    const characters = () => battle.members.map((m) => m.key).filter((k) => !party.get(k).downed)

    battle.raiseMaxSkillPoints(raiseKey, s.maxSkillPointRaise)

    /** Her CRIT DMG as the Skill's boost reads it: without her own boost on herself (the script subtracts what converts). */
    const readCd = () => battle.combatStats(me).CD - ownBoost()

    const boost = (ally: string, cd: number) => {
      heldCd.set(ally, cd)
      modifiers.apply({ id: SPARKLE_SKILL, target: ally, source: me, duration: { turns: SKILL_TURNS, tick: 'turnEnd' } })
    }

    const speedUp = () => {
      if (e < 1) return
      modifiers.apply({ id: SPARKLE_E1_SPD, target: me, source: me, spdPct: E1_SPD, duration: { turns: E1_SPD_TURNS, tick: 'turnEnd' } })
    }

    const gainFigment = (points: number) => {
      const n = Math.min(FIGMENT_MAX, stacks() + points)
      const duration = { turns: FIGMENT_TURNS, tick: 'turnEnd' as const, clock: me }
      modifiers.apply({ id: SPARKLE_FIGMENT, target: me, source: me, stacks: n, duration })
      if (e >= 2) {
        for (const enemy of battle.enemies.ids) modifiers.apply({ id: SPARKLE_E2_DEF, target: enemy, source: me, stacks: n, debuff: true, duration })
      }
    }

    timeline.bus.on('skillPointsChanged', ({ by, amount }) => {
      if (amount >= 0 || !alive()) return
      // Only ally characters count (the script): a memosprite's spending is not.
      if (by !== undefined && !battle.isCharacter(by)) return
      const spent = -amount
      gainFigment(spent)
      if (lv.major(2)) turnSpent += spent
      if (lv.major(1) && by !== undefined && holds(by)) party.gainEnergy(me, HOLDER_SPEND_ENERGY)
    })

    timeline.bus.on('turnStart', (turn) => {
      if (battle.isCharacter(turn.unit)) turnSpent = 0
    })

    timeline.bus.on('turnEnd', (turn) => {
      if (turnSpent >= FREE_SKILL_SPEND && alive()) freeSkill = true
      turnSpent = 0
      if (record > 0 && alive() && battle.isCharacter(turn.unit)) {
        const used = Math.min(record, battle.maxSkillPoints - battle.skillPoints)
        if (used > 0) {
          record -= used
          battle.gainSkillPoints(used, me)
        }
      }
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      battle.raiseMaxSkillPoints(raiseKey, 0)
      modifiers.remove(me, SPARKLE_FIGMENT)
      for (const enemy of battle.enemies.ids) modifiers.remove(enemy, SPARKLE_E2_DEF)
      record = 0
      freeSkill = false
    })

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new PolicyError(`${me}'s Skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new PolicyError(`${me}'s Skill target "${target}" is not an ally character`)
      if (party.get(target).downed) throw new PolicyError(`${me}'s Skill target "${target}" is downed`)
      return target
    }

    const teammateBuffs = (holder: boolean, ciphered: boolean, ally: string): InjectedBuff[] => [
      ...(holder ? levelBuff('CRIT_DMG', flatDelta + shareDelta * (heldCd.get(ally) ?? 0), 'team', 'Sparkle Skill CRIT DMG') : []),
      ...levelBuff('VULNERABILITY', stacks() * (figmentDelta + (ciphered ? cipherDelta : 0)), 'team', 'Sparkle Figment DMG taken'),
      // Fribbels ties the RES PEN to the boost itself, whether or not the trace is unlocked.
      ...(holder && !trace3() ? [{ stat: 'RES_PEN' as const, value: -RES_PEN, target: 'team' as const, label: 'Sparkle B3 locked' }] : []),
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
              if (lv.major(1)) party.gainEnergy(me, BASIC_TRACE_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: s.basic * lv.ratio('basic', '1130601', 0), hit: 0, toughness: TOUGHNESS_BASIC }],
              })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => freeSkill || battle.skillPoints >= 1,
          use: (target) => {
            const ally = checkTarget(target)
            // Read before the action: a repeat of it (Cerydra's copy) runs first and clears the flag.
            const free = freeSkill
            battle.performAction(me, 'skill', 'skill', () => {
              if (!free) battle.spendSkillPoints(1)
              freeSkill = false
              party.gainEnergy(me, SKILL_ENERGY)
              const cd = readCd()
              boost(ally, cd)
              if (e >= 6) for (const other of characters()) if (other !== me && other !== ally && cipher(other)) boost(other, cd)
              speedUp()
              if (ally !== me) timeline.advance(ally, SKILL_ADVANCE)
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
              const before = battle.skillPoints
              battle.gainSkillPoints(s.ultSkillPoints)
              const overflow = s.ultSkillPoints - (battle.skillPoints - before)
              record = Math.min(RECORD_MAX, record + Math.max(0, overflow))
              for (const ally of characters()) {
                modifiers.apply({ id: SPARKLE_CIPHER, target: ally, source: me, duration: { turns: CIPHER_TURNS, tick: 'turnEnd' } })
              }
              if (e >= 6 && characters().some(holds)) {
                const cd = readCd()
                for (const ally of characters()) if (ally !== me) boost(ally, cd)
              }
            }),
        },
      },

      quantities: {
        free_skill: () => freeSkill,
        figment_stacks: stacks,
        recorded_skill_points: () => record,
        cipher_turns_left: () => modifiers.get(me, SPARKLE_CIPHER)?.turnsLeft ?? 0,
      },

      attackerState: (): AttackerState => {
        const own = ownBoost()
        const ciphered = cipher(me)
        const injected: InjectedBuff[] = [
          ...(own > 0 ? [{ stat: 'CRIT_DMG' as const, value: own, target: 'self' as const, label: 'Sparkle Skill on herself' }] : []),
          ...(holds(me) && trace3() ? [{ stat: 'RES_PEN' as const, value: RES_PEN, target: 'self' as const, label: 'Sparkle B3' }] : []),
          ...levelBuff('VULNERABILITY', stacks() * (figmentDelta + (ciphered ? cipherDelta : 0)), 'self', 'Sparkle Figment DMG taken'),
        ]
        return {
          characterConditionals: {
            skillBuffs: false,
            cipherBuff: ciphered,
            talentStacks: stacks(),
            teamAtkBuff: trace3(),
            e1SpdBuff: modifiers.has(me, SPARKLE_E1_SPD),
            e2DefPen: e >= 2 && stacks() > 0,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const who: UnitId = attacker.key
        const holder = holds(who)
        const ciphered = cipher(who)
        const injected = teammateBuffs(holder, ciphered, who)
        return {
          characterConditionals: {
            skillBuffs: holder,
            teammateCDValue: holder ? (heldCd.get(who) ?? 0) : 0,
            cipherBuff: ciphered,
            talentStacks: stacks(),
            teamAtkBuff: trace3() && alive(),
            e2DefPen: e >= 2 && stacks() > 0,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      onBattleStart: ({ techniques }) => {
        speedUp()
        if (!techniques) return
        battle.gainSkillPoints(TECHNIQUE_SKILL_POINTS, me)
        party.gainEnergy(me, TECHNIQUE_ENERGY)
      },
    }
  },
}
