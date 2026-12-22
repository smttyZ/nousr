import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Gilgamesh (1509), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1509`). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1500/Gilgamesh.ts. Ability script: `ability-script.mjs 1509`.
 * Values are E0 (E3 / E5 in brackets).
 *
 * - Energy 360. Basic ATK "Halfhearted Blow": 100% (110%) ATK, +20 energy, +1 SP.
 * - Skill "Gate of Babylon" (no SP, +30 energy): gains King's Acknowledgement (ignore 30% (33%) DEF, 3 turns, up before the
 *   damage), then 280% (308%) to the primary and 140% (154%) to adjacent (E2: +100% / +50%). After it, Interest is cleared.
 * - Ultimate "Enuma Elish" (360 energy, +5): 400% (440%) ATK to all, then 10 bounces of 100% (110%) (E6: +80%).
 * - Talent "Amuse Me to the Fullest": a teammate's Ultimate gives King's Burden (Ultimate DMG +40% (44%), 3 turns). Before
 *   Interest first reaches 10 he only uses Basic ATK; from then on only the Skill, for the rest of the battle. Each action of
 *   another ally (a turn, extra turns and memosprite turns included; not a summon's, not an Ultimate or Follow-Up ATK) gives 1
 *   Interest, each worth SPD +10% of base. The script has no cap on Interest.
 * - Talent "I Grant You Permission To Strike" (with Saber, 1014, on the team): every attack of his or hers adds 1 to a tally.
 *   When an action ends with 8 or more, both use the Joint Follow-Up ATK: 400% (440%) of his ATK and 600% (660%) of hers to all
 *   enemies, he gains 3 Interest, she gets a fixed 120 energy, and her next Ultimate deals 200% (216%) damage. The tally
 *   restarts at 0, and the joint attack itself does not count.
 * - B1: his Ultimate +2 Interest; another ally's Ultimate +2 Interest and a fixed 30% of the energy it consumed. B2: CRIT DMG
 *   +25% per Interest ever gained, 6 stacks, kept. B3: while he is on the field allies ATK and CRIT DMG +20%, +1% per point of
 *   Max Energy above 140, up to +100% more (Fribbels).
 * - E1: King's Acknowledgement's DEF ignore also reaches teammates, ATK +60% (Fribbels); Skill also gives a fixed 40 energy.
 *   E2: +5 Interest at battle start and on his Ultimate. E4: Energy Regeneration Rate +20%. E6: allies' RES PEN +20%; a
 *   teammate's Ultimate gives 1 Golden Rule (max 3), his Ultimate spends them all for CRIT DMG +100% each on it.
 * - Technique: +3 Interest.
 *
 * Text, script and Fribbels:
 * - E6 RES PEN: the text says "ally characters" and the script leaves memosprites out (`RemoveServant`); Fribbels gives it to
 *   the whole team. Followed the text: it is taken off a memosprite's abilities.
 * - Joint attack: the text and the level table give Saber 600%, Fribbels gives her 400%. Followed the text.
 * - The Skill takes no Skill Point (the text names none; skill row BPNeed -1; Fribbels `skillPointsUsed(0)`).
 *
 * How energy consumed by a teammate is measured: energy at the start of its Ultimate, plus what it gained during it, minus
 * what it holds after. A unit with no energy bar (a special resource) consumes none, as the script has it.
 *
 * IN-GAME CHECK: the talent's skill row (150904) lists +10 Energy, which its text does not name. Not given.
 * IN-GAME CHECK: whether an extra turn counts as an ally "taking action". Read as yes.
 * IN-GAME CHECK: whether a character with a second resource held as energy (Phainon's Coreflame, Acheron) gives the energy.
 *   Read as no (the script skips units with `MaxSpecialSP`).
 * IN-GAME CHECK: which phase counts down King's Acknowledgement and King's Burden. Read as the end of his turns.
 * IN-GAME CHECK: whether King's Burden / Golden Rule react to an Ultimate of a departed teammate. Such an Ultimate cannot happen.
 *
 * IN-GAME CHECK: the joint attack's row (150905) lists +10 energy, which its text does not name. Given to him, as for other
 *   Follow-Up ATKs.
 *
 * NOT MODELLED:
 * - The Technique's 200% ATK hit on entering combat.
 * - Being Charmed (the Skill row 150909).
 * - B3 and Cosmic Life Sciences read Max Energy from the character's data, not from a cap another effect raised.
 */

const SABER = '1014'
const MAX_ENERGY = 360
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const E1_ENERGY = 40
const E4_ERR = 0.2
const REFUND_SHARE = 0.3
const BUFF_TURNS = 3
const PIQUED_AT = 10
const SPD_PER_INTEREST = 0.1
/** The top of Fribbels' slider; its only effect is on SPD, which the timeline handles itself. */
const SLIDER_MAX = 20
const HAUTEUR_CAP = 6
const ULT_INTEREST = 2
const E2_INTEREST = 5
const TECHNIQUE_INTEREST = 3
const GOLDEN_CAP = 3
const BOUNCES = 10
const E2_MAIN = 1.0
const E2_ADJACENT = 0.5
const E6_BOUNCE = 0.8
const E6_RES_PEN = 0.2
const EPSILON = 1e-9

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 120
const TOUGHNESS_BOUNCE = 6
const TOUGHNESS_JOINT = 60

const JOINT_TALLY = 8
const JOINT_ENERGY = 10
const JOINT_INTEREST = 3
const JOINT_SABER_ENERGY = 120
const BASIC_SPLIT = [0.3, 0.3, 0.4]
const SKILL_SPLIT = [0.1, 0.1, 0.2, 0.2, 0.4]

export const gilgameshModifierIds = (owner: string) => ({
  interest: `gilgamesh.interest:${owner}`,
  acknowledgement: `gilgamesh.kings_acknowledgement:${owner}`,
  burden: `gilgamesh.kings_burden:${owner}`,
})

export function gilgameshScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 3.08 : 2.8,
    skillAdjacent: eidolon >= 3 ? 1.54 : 1.4,
    ult: eidolon >= 5 ? 4.4 : 4.0,
    bounce: eidolon >= 5 ? 1.1 : 1.0,
    joint: eidolon >= 5 ? 4.4 : 4.0,
    jointSaber: eidolon >= 5 ? 6.6 : 6.0,
    /** What her next Ultimate's damage becomes. */
    saberUlt: eidolon >= 5 ? 2.16 : 2.0,
  }
}

export const Gilgamesh: Kit = {
  characterId: '1509',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const saber = battle.members.find((m) => m.kit.characterId === SABER)?.key
    const base = gilgameshScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '150901', 0),
      skill: base.skill * lv.ratio('skill', '150902', 0) + (e >= 2 ? E2_MAIN : 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '150902', 1) + (e >= 2 ? E2_ADJACENT : 0),
      ult: base.ult * lv.ratio('ult', '150903', 0),
      bounce: base.bounce * lv.ratio('ult', '150903', 1) + (e >= 6 ? E6_BOUNCE : 0),
    }
    const joint = {
      his: base.joint * lv.ratio('talent', '150905', 0),
      hers: base.jointSaber * lv.ratio('talent', '150905', 1),
      saberUlt: base.saberUlt * lv.ratio('talent', '150905', 5),
    }
    const defDelta = lv.delta('skill', '150902', 4)
    const burdenDelta = lv.delta('talent', '150904', 2)
    const ids = gilgameshModifierIds(me)

    let interest = 0
    /** Every point of Interest ever gained, for B2. */
    let gainedTotal = 0
    let piqued = false
    let golden = 0
    /** Attacks of his and Saber's since the last joint attack. */
    let tally = 0
    /** Saber's next Ultimate has the joint attack's boost. */
    let saberBoost = false
    /** Teammates in their Ultimate: the energy they held before it and what they gained since. */
    const ultimates = new Map<UnitId, { before: number, gained: number }>()

    if (e >= 4) party.setStats(me, { energyRegen: party.get(me).energyRegen + E4_ERR })

    const downed = () => party.get(me).downed
    const holds = (id: string) => timeline.modifiers.has(me, id)
    const hauteur = () => (lv.major(2) ? Math.min(HAUTEUR_CAP, gainedTotal) : 0)

    const applySpeed = () => {
      if (interest > 0) timeline.modifiers.apply({ id: ids.interest, target: me, source: me, stacks: interest, spdPct: SPD_PER_INTEREST * interest })
      else timeline.modifiers.remove(me, ids.interest)
    }
    const gainInterest = (n: number) => {
      if (downed()) return
      interest += n
      gainedTotal += n
      if (interest >= PIQUED_AT) piqued = true
      applySpeed()
    }
    const clearInterest = () => {
      interest = 0
      applySpeed()
    }
    const buff = (id: string) => {
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: BUFF_TURNS, tick: 'turnEnd' } })
    }

    // Talent: "When another ally target takes action". A summon (Lightning-Lord) is not an ally.
    timeline.bus.on('turnStart', ({ unit }) => {
      if (unit !== me && battle.isAlly(unit)) gainInterest(1)
    })

    // Talent, B1 and E6: a teammate's Ultimate.
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (kind !== 'ultimate' || actor === me || !battle.isCharacter(actor) || downed()) return
      buff(ids.burden)
      if (e >= 6) golden = Math.min(GOLDEN_CAP, golden + 1)
      if (!lv.major(1)) return
      gainInterest(ULT_INTEREST)
      ultimates.set(actor, { before: party.get(actor).energy, gained: 0 })
    })
    timeline.bus.on('energyGained', ({ unit, amount }) => {
      const used = ultimates.get(unit)
      if (used) used.gained += amount
    })
    timeline.bus.on('actionUsed', ({ actor, kind }) => {
      if (kind !== 'ultimate') return
      const used = ultimates.get(actor)
      if (!used) return
      ultimates.delete(actor)
      const consumed = used.before + used.gained - party.get(actor).energy
      if (consumed > EPSILON) party.gainEnergy(me, REFUND_SHARE * consumed, { fixed: true })
    })

    const basic = () => {
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_SPLIT }],
        })
      })
    }

    const skill = () => {
      battle.performAction(me, 'skill', 'skill', () => {
        if (e >= 1) party.gainEnergy(me, E1_ENERGY, { fixed: true })
        party.gainEnergy(me, SKILL_ENERGY)
        buff(ids.acknowledgement)
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{
            shape: 'blast',
            scaling: s.skill,
            adjacent: s.skillAdjacent,
            hit: 0,
            toughness: TOUGHNESS_SKILL,
            adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
            toughnessHits: SKILL_SPLIT,
          }],
        })
        clearInterest()
      })
    }

    const ultimate = () => {
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
        party.gainEnergy(me, ULT_ENERGY)
        if (lv.major(1)) gainInterest(ULT_INTEREST)
        if (e >= 2) gainInterest(E2_INTEREST)
        battle.attack({
          attacker: me,
          ability: 'ULT',
          parts: [
            { shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT },
            { shape: 'bounce', scaling: s.bounce, hits: BOUNCES, hit: 0, toughness: TOUGHNESS_BOUNCE },
          ],
        })
        golden = 0
      })
    }

    if (saber !== undefined) {
      const jointAttack = () =>
        battle.performAction(me, 'joint_attack', 'followUp', () => {
          party.gainEnergy(me, JOINT_ENERGY)
          battle.attack({
            attacker: me,
            ability: 'UNIQUE',
            parts: [{ shape: 'aoe', scaling: joint.his, hit: 0, toughness: TOUGHNESS_JOINT }],
          })
          battle.attack({ attacker: saber, ability: 'UNIQUE', parts: [{ shape: 'aoe', scaling: joint.hers, hit: 0 }] })
          // Its own two attacks do not count.
          tally = 0
          gainInterest(JOINT_INTEREST)
          party.gainEnergy(saber, JOINT_SABER_ENERGY, { fixed: true })
          saberBoost = true
        })
      timeline.bus.on('attackResolved', ({ attacker }) => {
        if (attacker === me || attacker === saber) tally += 1
      })
      timeline.bus.on('actionUsed', ({ actor, kind }) => {
        if (actor === saber && kind === 'ultimate') saberBoost = false
        if (tally >= JOINT_TALLY && !downed() && !party.get(saber).downed) jointAttack()
      })
    }

    const conditionals = () => ({
      a6TeamBuff: lv.major(3) && !downed(),
      kingsAcknowledgement: holds(ids.acknowledgement) && !downed(),
      e6ResPen: e >= 6 && !downed(),
    })

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => !piqued, use: basic },
        skill: { kind: 'skill', canUse: () => piqued, use: skill },
        ultimate: { kind: 'ultimate', canUse: () => !downed() && party.get(me).energy >= MAX_ENERGY - EPSILON, use: ultimate },
      },

      quantities: {
        interest: () => interest,
        interest_piqued: () => piqued,
        heros_hauteur: hauteur,
        kings_acknowledgement: () => holds(ids.acknowledgement),
        kings_burden: () => holds(ids.burden),
        golden_rule: () => golden,
        attack_tally: () => tally,
      },

      attackerState: () => ({
        characterConditionals: {
          ...conditionals(),
          herosHauteurStacks: hauteur(),
          interestSpdStacks: Math.min(SLIDER_MAX, interest),
          kingsBurden: holds(ids.burden),
          goldenRuleStacks: golden,
        },
        injectedBuffs: [
          ...(holds(ids.acknowledgement) ? levelBuff('DEF_PEN', defDelta, 'self', "King's Acknowledgement DEF ignore") : []),
          ...(holds(ids.burden) ? levelBuff('DMG_PERCENT', burdenDelta, 'self', "King's Burden", { damageType: 'ULT' }) : []),
        ],
      }),

      teammateState: (attacker) => {
        const state = conditionals()
        const injected: InjectedBuff[] = []
        if (e >= 1 && state.kingsAcknowledgement) injected.push(...levelBuff('DEF_PEN', defDelta, 'team', "King's Acknowledgement DEF ignore"))
        if (state.e6ResPen && battle.memospritesOf(attacker.key).length > 0) {
          for (const abilityKind of ['MEMO_SKILL', 'MEMO_TALENT']) {
            injected.push({ stat: 'RES_PEN', value: -E6_RES_PEN, target: 'team', abilityKind, label: 'Gilgamesh E6 is for characters only' })
          }
        }
        if (saberBoost && attacker.key === saber) {
          injected.push({
            stat: 'FINAL_DMG', value: joint.saberUlt - 1, target: 'team', damageType: 'ULT', label: 'Gilgamesh and Saber, Joint Follow-Up ATK',
          })
        }
        return { characterConditionals: state, injectedBuffs: injected }
      },

      onBattleStart: ({ techniques }) => {
        if (e >= 2) gainInterest(E2_INTEREST)
        if (techniques) gainInterest(TECHNIQUE_INTEREST)
      },
    }
  },
}
