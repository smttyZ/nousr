import type { Battle, Member } from '../battle/battle'
import { AHA, AHA_BASE_SPD } from '../battle/elation'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import type { ElationExtraHit, InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Aeon ★ Aha (1511), Elation, Quantum, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1511`) and the ability
 * script (`ability-script.mjs 1511`, Avatar_Nihilux_10_Ability.json). Damage multiples are priced by Fribbels (`AeonAha.ts`).
 *
 * - Wishpower (no energy bar, the script's SpecialSP): 8 needed for the Ultimate, which spends 8; overflow up to 10 stays. +1 after
 *   her Basic ATK, Skill or Elation Skill; +1 at the start of each turn of the Emanator of Elation; +1 from the Talent below; trace
 *   B2: +1 on a heal or a new Shield from a teammate, once between Ultimates.
 * - Basic ATK: 50% (55% at E3), +1 SP.
 * - Skill: -1 SP, one other ally becomes the Emanator of Elation (until she picks another; Elation +20%, 22% at E5), then her
 *   Follow-Up ATK: 50% on all enemies (55% at E5). Trace B1: that attack also deals 20% Elation DMG that the EMANATOR deals (script:
 *   OverrideAttacker: its element, Elation, CRIT and Certified Banger), and recovers 1 SP.
 * - Ultimate: Faces of Elation for 3 turns (down at the start of her turns), Aha advances 20%, then 200% on all enemies and 5 bounces
 *   of 60% (216% / 64.8% at E3). The buff is on before the damage (script order).
 * - Talent: when a Punchline gain leaves the team at 40 or more, she gains 1 Wishpower and all allies get CRIT DMG +40% (44% at E5)
 *   for 3 of their turns; again only after Aha's turn has ended. The script inserts it, so it happens after the action in progress.
 * - Elation Skill: `last` in every Instant; 60% on all enemies (63% at E3, 66% at E5), then, inside an Instant, True DMG of 20% (25% at
 *   E4) of the non-True DMG allies have dealt in it, her own hit included, split evenly over the enemies.
 * - "Aha Instant" base SPD is hers (character plus light cone base SPD) whenever she is in the team (the series description text).
 * - Faces of Elation ascends the path (Innate Traces): Bliss returns 10% of what an Instant consumed; she has CRIT Rate +12% and 30%
 *   DEF ignore (E2: 20% and 60%, level 2 of the ascension). Fribbels applies her own two.
 * - Traces: B3: at 125 / 150 SPD Elation +120% / +150% (Fribbels, from the SPD it computes) and a 30% advance at the start of battle.
 * - Eidolons: E1: +5 Wishpower at the start, team Merrymake 15% while she is on the field. E4: True DMG 25%, and her Elation DMG counts
 *   all teammates' Certified Banger on top. E6: after her first Ultimate, +100 Punchline and Aha advances 100%.
 * - Technique: Aha takes an extra turn with a fixed 20 Punchline at the start of battle.
 *
 * Fribbels approximations cancelled here: its Skill hit adds B1's 20% as her own Quantum damage (switch off, the Emanator's hit is
 * dealt instead); its Elation Skill hit carries a fixed True DMG share (cancelled by an injected buff, the True DMG is dealt from the
 * real Instant tally); its teammate switch adds True DMG to other characters' Elation Skills (off).
 *
 * NOT MODELLED:
 * - Elation Debt (talent The True Story of Aha, and E6's 20% floor): HP already claimed, which only brings a kill forward. Enemies
 *   never die here.
 * - SPD buffs that exist only on the timeline do not reach trace B3's threshold in the kernel.
 * - Her Follow-Up ATK is Fribbels' SKILL ability, so buffs Fribbels gives only to hits tagged Follow-Up do not reach it.
 * - The Technique's dimension. Optical Illusion.
 *
 * IN-GAME CHECK notes mark readings neither the text nor the script settles.
 */

const WISH_COST = 8
const WISH_CAP = 10
const E1_WISH = 5

const PUNCHLINE_THRESHOLD = 40
const CD_TURNS = 3
const FACES_TURNS = 3
const ULT_AHA_ADVANCE = 0.2
const BOUNCES = 5
const E6_PUNCHLINE = 100
const E6_ADVANCE = 1
const START_ADVANCE = 0.3
const TECHNIQUE_PUNCHLINE = 20
/** Innate Trace 151129: Bliss returned (parameter 1, the same at both levels). */
const BLISS_REFUND = 0.1
const B1_ELATION = 0.2
const TRUE_SHARE = 0.2
const E4_TRUE_SHARE = 0.25
/** Fribbels' slider for `e4TeammateCertifiedBangerStacks` ends at 600. */
const E4_SLIDER_MAX = 600

const TOUGHNESS_BASIC = 30
const TOUGHNESS_FUA = 30
const TOUGHNESS_ULT_AOE = 60
const TOUGHNESS_ULT_BOUNCE = 15
const TOUGHNESS_ELATION = 30

const EPSILON = 1e-9

export const AEON_AHA_EMANATOR = 'aeonAha.emanator'
export const AEON_AHA_FACES = 'aeonAha.faces_of_elation'
export const AEON_AHA_CRIT_DMG = 'aeonAha.talent_crit_dmg'
export const AEON_AHA_EXTRA = 'aeonAha.emanator_elation'
export const AEON_AHA_TRUE = 'aeonAha_true'

/** Multiples and buffs at the maximum level of the eidolon (E3: Ultimate, Basic, Elation Skill; E5: Skill, Talent, Elation Skill). */
export function aeonAhaScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 0.55 : 0.5,
    fua: eidolon >= 5 ? 0.55 : 0.5,
    emanatorElation: eidolon >= 5 ? 0.22 : 0.2,
    ultAoe: eidolon >= 3 ? 2.16 : 2,
    ultBounce: eidolon >= 3 ? 0.648 : 0.6,
    critDmg: eidolon >= 5 ? 0.44 : 0.4,
    elationSkill: eidolon >= 5 ? 0.66 : eidolon >= 3 ? 0.63 : 0.6,
    trueShare: eidolon >= 4 ? E4_TRUE_SHARE : TRUE_SHARE,
  }
}

export const AeonAha: Kit = {
  characterId: '1511',
  path: 'Elation',
  element: 'Quantum',
  maxEnergy: 0,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, elation, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = aeonAhaScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '151101', 0),
      fua: base.fua * lv.ratio('skill', '151102', 1),
      ultAoe: base.ultAoe * lv.ratio('ult', '151103', 1),
      ultBounce: base.ultBounce * lv.ratio('ult', '151103', 3),
      elationSkill: base.elationSkill * lv.ratio('elation', '151120', 0),
    }
    const emanatorDelta = lv.delta('skill', '151102', 0)
    const critDmgDelta = lv.delta('talent', '151104', 8)

    let wish = 0
    let emanator: UnitId | undefined
    /** Trace B2 has given its Wishpower since the last Ultimate. */
    let healedWish = false
    /** E6's "first time". */
    let firstUltimate = true
    /** The Talent has fired since Aha's last turn ended. */
    let talentUsed = false
    /** The Talent's insert waits for the action in progress to end. */
    let talentPending = false
    /** True while the Follow-Up ATK deals the Emanator's Elation DMG: only then is that extra hit asked for. */
    let emanatorStrikes = false

    const alive = () => !party.get(me).downed
    const faces = () => timeline.modifiers.has(me, AEON_AHA_FACES)
    const critDmgOn = (unit: UnitId) => timeline.modifiers.has(unit, AEON_AHA_CRIT_DMG)
    const gainWish = (n: number) => {
      wish = Math.min(WISH_CAP, wish + n)
    }
    const teammatesBanger = () =>
      battle.members.reduce((sum, m) => (m.key === me ? sum : sum + elation.certifiedBanger(m.key)), 0)

    elation.setAhaBaseSpd(self.stats.baseSpd)

    // IN-GAME CHECK: the CRIT DMG's 3 turns are read as counting down at the end of each ally's turns, not counting the turn it came in.
    const talent = () => {
      talentPending = false
      if (!alive()) return
      battle.performAction(me, 'talent_wishpower', 'trigger', () => {
        gainWish(1)
        for (const member of battle.members) {
          if (party.get(member.key).downed) continue
          timeline.modifiers.apply({ id: AEON_AHA_CRIT_DMG, target: member.key, source: me, duration: { turns: CD_TURNS, tick: 'turnEnd' } })
        }
      })
    }
    // IN-GAME CHECK: "40" read as the Punchline the team has after a gain, not as the total gained since the last re-arm (the script's
    // third condition is obfuscated and it also keeps a running total).
    timeline.bus.on('punchlineChanged', ({ before, after }) => {
      if (talentUsed || after <= before || after < PUNCHLINE_THRESHOLD - EPSILON || !alive()) return
      talentUsed = true
      if (battle.actionSerialInProgress === undefined) talent()
      else talentPending = true
    })
    timeline.bus.on('actionUsed', () => {
      if (talentPending && battle.actionSerialInProgress === undefined) talent()
    })

    timeline.bus.on('turnStart', ({ unit }) => {
      // IN-GAME CHECK: whether an extra turn of the Emanator's counts as "the start of their turn" (read as yes, like durations).
      if (unit === emanator && alive()) gainWish(1)
    })
    timeline.bus.on('turnEnd', ({ unit }) => {
      // IN-GAME CHECK: an extra turn of Aha's (Yao Guang, the Technique) also re-arms the Talent ("after Aha's turn ends").
      if (unit === AHA) talentUsed = false
    })

    /** Trace B2: "When receiving healing or a Shield provided by a teammate". */
    const cared = (unit: UnitId, source: UnitId) => {
      if (unit !== me || healedWish || !lv.major(2)) return
      const provider = battle.ownerOf(source) ?? source
      if (provider === me || !battle.members.some((m) => m.key === provider)) return
      healedWish = true
      gainWish(1)
    }
    timeline.bus.on('healed', ({ unit, source }) => cared(unit, source))
    timeline.bus.on('shieldGranted', ({ unit, source }) => cared(unit, source))

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === AEON_AHA_FACES && modifier.target === me) elation.setAscension(me, undefined)
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === emanator) {
        timeline.modifiers.remove(unit, AEON_AHA_EMANATOR)
        emanator = undefined
      }
      if (unit !== me) return
      // The script's modifiers go when the caster does. The Talent's CRIT DMG is a common buff and stays.
      talentPending = false
      timeline.modifiers.remove(me, AEON_AHA_FACES)
      if (emanator !== undefined) timeline.modifiers.remove(emanator, AEON_AHA_EMANATOR)
      emanator = undefined
      elation.setAhaBaseSpd(AHA_BASE_SPD)
    })

    const followUp = () =>
      battle.performAction(me, 'skill_follow_up', 'followUp', () => {
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{ shape: 'aoe', scaling: s.fua, hit: 0, toughness: TOUGHNESS_FUA }],
        })
        if (!lv.major(1)) return
        const target = emanator
        if (target !== undefined) {
          emanatorStrikes = true
          try {
            battle.attack({
              attacker: target,
              ability: 'EXTRA',
              parts: [{ shape: 'aoe', scaling: B1_ELATION, hit: battle.extraHitIndex(target, AEON_AHA_EXTRA) }],
            })
          } finally {
            emanatorStrikes = false
          }
        }
        battle.gainSkillPoints(1, me)
      })

    const emanatorTarget = (target: string | undefined): UnitId => {
      if (target === undefined) throw new PolicyError(`${me}'s skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target) || target === me) throw new PolicyError(`${me}'s skill target "${target}" is not another ally character`)
      if (party.get(target).downed) throw new PolicyError(`${me}'s skill target "${target}" is downed`)
      return target
    }

    const ultimate = () =>
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        wish -= WISH_COST
        healedWish = false
        timeline.modifiers.apply({ id: AEON_AHA_FACES, target: me, source: me, duration: { turns: FACES_TURNS, tick: 'turnStart' } })
        elation.setAscension(me, { level: e >= 2 ? 2 : 1, refund: BLISS_REFUND })
        elation.advanceAha(ULT_AHA_ADVANCE)
        battle.attack({
          attacker: me,
          ability: 'ULT',
          parts: [
            { shape: 'aoe', scaling: s.ultAoe, hit: 0, toughness: TOUGHNESS_ULT_AOE },
            { shape: 'bounce', scaling: s.ultBounce, hits: BOUNCES, hit: 0, toughness: TOUGHNESS_ULT_BOUNCE },
          ],
        })
        if (e >= 6 && firstUltimate) {
          // Punchline first: with none, Aha is not in the Action Order and could not advance.
          elation.gainPunchline(E6_PUNCHLINE, me)
          elation.advanceAha(E6_ADVANCE)
        }
        firstUltimate = false
      })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
              gainWish(1)
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (targetKey) => {
            const target = emanatorTarget(targetKey)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              if (emanator !== undefined && emanator !== target) timeline.modifiers.remove(emanator, AEON_AHA_EMANATOR)
              emanator = target
              timeline.modifiers.apply({ id: AEON_AHA_EMANATOR, target, source: me })
              gainWish(1)
            })
            followUp()
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => wish >= WISH_COST,
          use: ultimate,
        },
      },

      elationSkill: {
        order: 0,
        last: true,
        use: (use) =>
          battle.performAction(me, 'elation_skill', 'elationSkill', () => {
            battle.attack({
              attacker: me,
              ability: 'ELATION_SKILL',
              parts: [{ shape: 'aoe', scaling: s.elationSkill, hit: 0, toughness: TOUGHNESS_ELATION }],
            })
            const total = base.trueShare * use.dealt()
            if (total > 0) {
              const enemies = battle.enemies.ids
              for (const enemy of enemies) {
                battle.dealFlatDamage({ attacker: me, enemy, amount: total / enemies.length, kind: 'TRUE', label: AEON_AHA_TRUE })
              }
            }
            gainWish(1)
          }),
      },

      quantities: {
        wishpower: () => wish,
        faces_of_elation: () => faces(),
        certified_banger: () => elation.certifiedBanger(me),
        emanator_set: () => emanator !== undefined,
      },

      attackerState: () => {
        const others = e >= 4 ? teammatesBanger() : 0
        // What is above the E4 slider goes onto the two counts Fribbels would have added it to.
        const inSlider = Math.min(others, E4_SLIDER_MAX)
        const above = others - inSlider
        const injectedBuffs: InjectedBuff[] = [
          // Fribbels' Elation Skill hit carries a fixed True DMG share; the real one is dealt from the Instant's tally.
          { stat: 'TRUE_DMG', value: -base.trueShare, target: 'self', abilityKind: 'ELATION_SKILL', label: 'Aeon Aha True DMG (dealt by the kit)' },
          ...(critDmgOn(me) ? levelBuff('CRIT_DMG', critDmgDelta, 'team', 'Aeon Aha Talent CRIT DMG') : []),
        ]
        return {
          injectedBuffs,
          characterConditionals: {
            punchlineStacks: (elation.accounted ?? 0) + above,
            certifiedBangerStacks: elation.certifiedBanger(me) + above,
            e4TeammateCertifiedBangerStacks: inSlider,
            talentCdBuff: critDmgOn(me),
            facesOfElation: faces(),
            traceFuaElationDmg: false,
            traceSpdElation: lv.major(3),
            e1Merrymake: e >= 1,
          },
        }
      },

      teammateState: (attacker) => {
        const isEmanator = attacker.key === emanator
        const critDmg = critDmgOn(attacker.key)
        const extra: ElationExtraHit | undefined = emanatorStrikes && isEmanator
          ? { id: AEON_AHA_EXTRA, damageType: 'ELATION', multiple: B1_ELATION, punchline: elation.certifiedBanger(attacker.key) }
          : undefined
        return {
          injectedBuffs: [
            ...(isEmanator ? levelBuff('ELATION', emanatorDelta, 'team', 'Aeon Aha Emanator of Elation') : []),
            ...(critDmg ? levelBuff('CRIT_DMG', critDmgDelta, 'team', 'Aeon Aha Talent CRIT DMG') : []),
          ],
          ...(extra && { extraHits: [extra] }),
          characterConditionals: {
            emanatorElationBuff: isEmanator,
            talentCdBuff: critDmg,
            facesOfElation: faces(),
            elationSkillTrueDmg: false,
            e1Merrymake: e >= 1 && alive(),
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        if (e >= 1) gainWish(E1_WISH)
        if (lv.major(3)) timeline.advance(me, START_ADVANCE)
        if (techniques) elation.grantFixedInstant({ punchline: TECHNIQUE_PUNCHLINE, by: me })
      },
    }
  },
}
