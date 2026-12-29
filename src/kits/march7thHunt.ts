import type { Battle, HitPart, Member } from '../battle/battle'
import type { Path } from '../battle/party'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import { EXTRA_ABILITY } from '../kernel/types'
import type { ExtraHit, ExtraHitElement, InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * March 7th (1224, The Hunt, Imaginary), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1224`), the ability script
 * (`ability-script.mjs 1224`) and Fribbels' `conditionals/character/1200/March7thImaginary.ts`. Energy 110.
 *
 * Abilities (Lv6/10/10/10 -> E3: Skill 12, Basic 7; E5: Ultimate 12, Talent 12)
 * - Basic ATK: 100% (110%), +20 energy, +1 SP, +1 Charge, toughness 30 (split 0.4 / 0.6 as the script's HitSplitRatio).
 * - Skill: one ally other than herself becomes "Shifu" (only the latest), SPD +10% (10.8%). -1 SP, +30 energy.
 * - Ultimate (110, +5): 240% (259.2%) to one enemy, toughness 90. The next Enhanced Basic ATK has 2 more initial hits and +20%
 *   chance of an extra hit (does not stack).
 * - Talent: +1 Charge each time Shifu uses an attack or Ultimate (once per action). At 7 Charge or more (cap 10) she immediately
 *   takes action (gauge to 0, the script's SetActionDelay 0), deals 80% (88%) more DMG, her Basic ATK is Enhanced and there is
 *   no Skill. The Enhanced Basic ATK consumes 7 Charge when it ends.
 * - Enhanced Basic ATK: 3 (5) hits of 80% (88%), then at the last hit a 60% (80%) fixed chance of one more, at most 3 more.
 *   +30 energy, no SP, toughness 15 per hit. Priced at the expected count 3 + p + p^2 + p^3 (4.176 normally, 6.952 after the
 *   Ultimate). The count goes above Fribbels' slider (3 to 6), so the kit leaves the slider at 3 and states the multiple itself.
 * - With Shifu on the field, each Basic ATK and each Enhanced hit: Shifu in Erudition, Destruction, Hunt, Remembrance or Elation gives
 *   Additional DMG of 20% (22%) of her ATK in Shifu's Type; Harmony, Nihility, Preservation or Abundance doubles the toughness
 *   reduction of that instance. The Ultimate does neither.
 * - Trace 1: advances 25% at battle start. Trace 2: she reduces the toughness of enemies weak to Shifu's Type (the break is
 *   Imaginary). Trace 3: after the Enhanced Basic ATK, Shifu gets CRIT DMG +60% and Break Effect +36% for 2 turns.
 * - E1: SPD +10% while Shifu is on the field. E2: after Shifu's Basic ATK or Skill on an enemy, a Follow-Up ATK of 60% on its
 *   primary target (+5 energy, +1 Charge, the path effect), once between her turns. E4: +5 energy at her turn start.
 *   E6: the next Enhanced Basic ATK after an Ultimate has CRIT DMG +50% (not its Additional DMG: the script's ByAttackType Normal).
 * - Technique: +30 energy (hers), and +1 Charge per teammate who uses a Technique, at most 3.
 *
 * Differences from Fribbels
 * - The Talent's DMG boost is on "the DMG she deals" while enhanced: Fribbels puts it on Basic and Additional DMG only, always.
 *   Its switch is off and the kit injects the boost on everything while enhanced (Ultimate and Follow-Up included).
 * - Fribbels' Additional DMG is Imaginary; the text gives Shifu's Type, so it is the kit's own extra hit (`extraHits`).
 * - Fribbels' teammate SPD reaches the whole team and its CRIT DMG / Break Effect need Shifu to be on: the kit switches them on for
 *   Shifu only, and injects the trace buff on a former Shifu who still has it.
 *
 * Readings
 * - "Once per turn" (E2) is once between March 7th's turns: the script's cooldown modifier is removed at her OnPhase2.
 * - The E2 primary target is the target of Shifu's first attacking part (an all-enemy attack: the primary enemy).
 * - Both E2's and Additional DMG use the same attack timing as the hit they ride on: they are priced before that hit's toughness is
 *   applied, so a break in the middle of the Enhanced Basic ATK does not raise the later hits (the whole attack is one instance).
 *
 * IN-GAME CHECK: whether "once per turn" for E2 resets on anyone's turn instead of hers.
 * IN-GAME CHECK: the Trace 3 buffs count down at the end of Shifu's turns (the script names no phase; the usual one is used).
 * IN-GAME CHECK: a teammate's Technique gives her Charge whether or not she uses her own (built: yes).
 *
 * NOT MODELLED
 * - Crowd control on her or on Shifu (allies are never controlled).
 * - An attack by Shifu's memosprite or summon does not give Charge (the script listens on Shifu only).
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ENHANCED_ENERGY = 30
const FOLLOW_UP_ENERGY = 5
const E4_ENERGY = 5
const TECHNIQUE_ENERGY = 30

export const CHARGE_NEEDED = 7
export const CHARGE_CAP = 10
const TECHNIQUE_CHARGE_CAP = 3

const BASE_HITS = 3
const ULT_HITS = 2
const EXTRA_CHANCE = 0.6
const ULT_CHANCE = 0.2
const MAX_EXTRA_HITS = 3

const TRACE_ADVANCE = 0.25
const TRACE_TURNS = 2
const TRACE_CD = 0.6
const TRACE_BE = 0.36
const E1_SPD = 0.1
const E2_MULTIPLE = 0.6

const TOUGHNESS_BASIC = 30
const TOUGHNESS_PER_HIT = 15
const TOUGHNESS_ULT = 90
const TOUGHNESS_FOLLOW_UP = 30
const SUPPORT_TOUGHNESS = 2
const HIT_SPLIT = [0.4, 0.6] as const

const EPSILON = 1e-9

const DAMAGE_PATHS: ReadonlySet<Path> = new Set(['Erudition', 'Destruction', 'Hunt', 'Remembrance', 'Elation'])

export const SHIFU_SPD = 'march7thHunt.shifu_spd'
export const E1_SPD_MODIFIER = 'march7thHunt.e1_spd'
export const TRACE_BUFF = 'march7thHunt.tide_tamer'

/** Multiples at the maximum level for this eidolon. */
export function march7thHuntScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    enhanced: eidolon >= 3 ? 0.88 : 0.8,
    additional: eidolon >= 3 ? 0.22 : 0.2,
    skillSpd: eidolon >= 3 ? 0.108 : 0.1,
    ult: eidolon >= 5 ? 2.592 : 2.4,
    talentDmg: eidolon >= 5 ? 0.88 : 0.8,
  }
}

/** The extra hits of the Enhanced Basic ATK: hit k happens with probability p^k. */
const extraHitShares = (p: number) => Array.from({ length: MAX_EXTRA_HITS }, (_, k) => p ** (k + 1))

/** The expected number of hits of the Enhanced Basic ATK, with the Ultimate's bonus or without. */
export function expectedHits(ultimate: boolean): number {
  const p = EXTRA_CHANCE + (ultimate ? ULT_CHANCE : 0)
  return BASE_HITS + (ultimate ? ULT_HITS : 0) + extraHitShares(p).reduce((a, b) => a + b, 0)
}

export const March7thHunt: Kit = {
  characterId: '1224',
  path: 'Hunt',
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
    const max = march7thHuntScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '122401', 0),
      enhanced: max.enhanced * lv.ratio('basic', '122408', 0),
      additional: max.additional * lv.ratio('skill', '122402', 1),
      skillSpd: max.skillSpd * lv.ratio('skill', '122402', 0),
      ult: max.ult * lv.ratio('ult', '122403', 0),
      talentDmg: max.talentDmg * lv.ratio('talent', '122404', 1),
    }
    // Fribbels applies the Skill's SPD at the maximum level (K15a).
    const spdDelta = lv.delta('skill', '122402', 0)

    let shifu: string | undefined
    let charge = 0
    let ultBuff = false
    let enhancedNow = false
    let e2Used = false
    /** Where Shifu's attack in progress is aimed, for E2's Follow-Up. */
    let shifuTarget: UnitId | undefined

    const downed = () => party.get(me).downed
    const enhanced = () => charge >= CHARGE_NEEDED
    /** Shifu, if designated and standing. */
    const active = () => (shifu !== undefined && !party.get(shifu).downed && !downed() ? shifu : undefined)
    const shifuKit = () => (active() === undefined ? undefined : battle.member(shifu!).kit)
    const dealsAdditional = () => shifuKit() !== undefined && DAMAGE_PATHS.has(shifuKit()!.path)
    const toughnessFactor = () => (shifuKit() !== undefined && !DAMAGE_PATHS.has(shifuKit()!.path) ? SUPPORT_TOUGHNESS : 1)
    /** Trace 2: an enemy weak to Shifu's Type loses toughness to her. */
    const ignoresWeakness = () => {
      const kit = shifuKit()
      const { weaknesses } = battle
      return lv.major(2) && kit !== undefined && (weaknesses === 'all' || weaknesses.includes(kit.element))
    }
    /** Her Additional DMG, in Shifu's Type, priced at 1.0 x ATK so the parts carry the multiples. */
    const additionalHit = (): ExtraHit | undefined =>
      dealsAdditional()
        ? { id: `${me}.shifu_additional`, damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1, element: shifuKit()!.element as ExtraHitElement }
        : undefined

    const gainCharge = (amount: number) => {
      if (downed()) return
      const before = enhanced()
      charge = Math.min(CHARGE_CAP, charge + amount)
      if (!before && enhanced()) timeline.advance(me, 1)
    }

    const applyShifuSpd = () => {
      if (shifu === undefined) return
      modifiers.apply({ id: SHIFU_SPD, target: shifu, source: me, spdPct: s.skillSpd })
      if (e >= 1) modifiers.apply({ id: E1_SPD_MODIFIER, target: me, source: me, spdPct: E1_SPD })
    }

    const dropShifu = () => {
      if (shifu !== undefined && party.has(shifu)) modifiers.remove(shifu, SHIFU_SPD)
      modifiers.remove(me, E1_SPD_MODIFIER)
      shifu = undefined
      shifuTarget = undefined
    }

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me || unit === shifu) dropShifu()
    })

    timeline.bus.on('turnStart', ({ unit }) => {
      if (unit !== me) return
      e2Used = false
      if (e >= 4) party.gainEnergy(me, E4_ENERGY)
    })

    /** The Additional DMG riding on `hits` hits, as its own parts. Nothing without a Shifu of those paths. */
    const additional = (target: UnitId, hits: number) => {
      if (!dealsAdditional()) return
      const id = additionalHit()!.id
      battle.attack({
        attacker: me,
        ability: EXTRA_ABILITY,
        parts: [{ shape: 'single', target, scaling: s.additional * hits, hit: battle.extraHitIndex(me, id), additional: true }],
      })
    }

    const basicAttack = (target: UnitId) => {
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        const part: HitPart = {
          shape: 'single',
          target,
          scaling: s.basic,
          hit: 0,
          toughness: TOUGHNESS_BASIC * toughnessFactor(),
          toughnessHits: HIT_SPLIT,
          ignoresWeakness: ignoresWeakness(),
        }
        additional(target, 1)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [part] })
        gainCharge(1)
      })
    }

    const enhancedBasic = (target: UnitId) => {
      battle.performAction(me, 'enhanced_basic', 'basic', () => {
        const hits = expectedHits(ultBuff)
        const p = EXTRA_CHANCE + (ultBuff ? ULT_CHANCE : 0)
        const initial = BASE_HITS + (ultBuff ? ULT_HITS : 0)
        const shares = [...Array.from({ length: initial }, () => 1), ...extraHitShares(p)].map((h) => h / hits)
        party.gainEnergy(me, ENHANCED_ENERGY)
        enhancedNow = true
        try {
          additional(target, hits)
          battle.attack({
            attacker: me,
            ability: 'BASIC',
            parts: [{
              shape: 'single',
              target,
              scaling: s.enhanced * hits,
              hit: 0,
              toughness: TOUGHNESS_PER_HIT * hits * toughnessFactor(),
              toughnessHits: shares,
              ignoresWeakness: ignoresWeakness(),
            }],
          })
        } finally {
          enhancedNow = false
        }
        ultBuff = false
        charge -= CHARGE_NEEDED
        const who = active()
        if (lv.major(3) && who !== undefined) {
          modifiers.apply({ id: TRACE_BUFF, target: who, source: me, duration: { turns: TRACE_TURNS, tick: 'turnEnd' } })
        }
      })
    }

    const followUp = (target: UnitId) => {
      battle.performAction(me, 'follow_up', 'followUp', () => {
        party.gainEnergy(me, FOLLOW_UP_ENERGY)
        additional(target, 1)
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{
            shape: 'single',
            target,
            scaling: E2_MULTIPLE,
            hit: 0,
            toughness: TOUGHNESS_FOLLOW_UP * toughnessFactor(),
            toughnessHits: HIT_SPLIT,
            ignoresWeakness: ignoresWeakness(),
          }],
        })
        gainCharge(1)
      })
    }

    timeline.bus.on('actionStarted', ({ actor }) => {
      if (actor === shifu) shifuTarget = undefined
    })
    timeline.bus.on('attackResolved', ({ attacker, parts }) => {
      if (attacker !== shifu || shifuTarget !== undefined) return
      const part = parts.find((p) => !p.additional)
      if (part === undefined) return
      shifuTarget = (part.shape === 'single' || part.shape === 'blast') && part.target !== undefined ? part.target : battle.primary
    })

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== shifu || action.summon !== undefined || action.kind === 'trigger' || downed()) return
      const attacked = action.enemiesHit.length > 0
      if (!attacked && action.kind !== 'ultimate') return
      gainCharge(1)
      if (e >= 2 && !e2Used && attacked && (action.kind === 'basic' || action.kind === 'skill') && active() !== undefined) {
        e2Used = true
        followUp(shifuTarget ?? battle.primary)
      }
    })

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and her attacks target an enemy`)
      return target
    }

    const canUltimate = () => !downed() && party.get(me).energy >= MAX_ENERGY - EPSILON

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: (target) => (enhanced() ? enhancedBasic(enemyTarget(target)) : basicAttack(enemyTarget(target))),
        },
        skill: {
          kind: 'skill',
          canUse: () => !enhanced() && battle.skillPoints >= 1,
          use: (target) => {
            if (enhanced()) throw new Error(`${me}: no Skill while her Basic ATK is Enhanced`)
            if (target === undefined) throw new PolicyError(`${me}'s Skill needs a target: the ally who becomes Shifu (the policy rule's "target")`)
            if (!battle.isCharacter(target) || target === me) throw new PolicyError(`${me}'s Skill target "${target}" is not another ally character`)
            if (party.get(target).downed) throw new PolicyError(`${me}'s Skill target "${target}" is downed`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              if (shifu !== target) dropShifu()
              shifu = target
              applyShifuSpd()
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: canUltimate,
          use: (target) => {
            if (!canUltimate()) throw new Error(`${me}: the Ultimate needs ${MAX_ENERGY} energy`)
            const enemy = enemyTarget(target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'single', target: enemy, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT, ignoresWeakness: ignoresWeakness() }],
              })
              ultBuff = true
            })
          },
        },
      },

      quantities: {
        charge: () => charge,
        enhanced: () => enhanced(),
        has_shifu: () => active() !== undefined,
        ultimate_buff: () => ultBuff,
      },

      attackerState: () => {
        const injected: InjectedBuff[] = []
        if (enhanced()) injected.push({ stat: 'DMG_PERCENT', value: s.talentDmg, target: 'self', label: 'March 7th Talent' })
        const extra = additionalHit()
        return {
          characterConditionals: {
            enhancedBasic: enhancedNow,
            basicAttackHits: BASE_HITS,
            talentDmgBuff: false,
            selfSpdBuff: modifiers.has(me, E1_SPD_MODIFIER),
            masterAdditionalDmgBuff: false,
            masterToughnessRedBuff: false,
            e6CdBuff: e >= 6 && ultBuff && enhancedNow,
          },
          ...(extra && { extraHits: [extra] }),
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const isShifu = attacker.key === active()
        const buffed = modifiers.has(attacker.key, TRACE_BUFF)
        const injected: InjectedBuff[] = []
        if (isShifu) injected.push(...levelBuff('SPD_PERCENT', spdDelta, 'team', 'March 7th Skill SPD'))
        else if (buffed) {
          injected.push(
            { stat: 'CRIT_DMG', value: TRACE_CD, target: 'team', label: 'March 7th Tide Tamer' },
            { stat: 'BREAK_EFFECT', value: TRACE_BE, target: 'team', label: 'March 7th Tide Tamer' },
          )
        }
        return {
          characterConditionals: { masterBuff: isShifu, masterCdBeBuffs: isShifu && buffed },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) timeline.advance(me, TRACE_ADVANCE)
        if (techniques) party.gainEnergy(me, TECHNIQUE_ENERGY)
        const users = battle.members.filter((m) => m.key !== me && (m.technique ?? techniques)).length
        gainCharge(Math.min(TECHNIQUE_CHARGE_CAP, users))
      },
    }
  },
}
