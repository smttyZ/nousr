import type { Battle, HitPart, Member } from '../battle/battle'
import type { ElationSkillUse } from '../battle/elation'
import type { UnitId } from '../engine/events'
import type { ConditionalValues, InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Sparxie (1501), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1501`), her ability script
 * (`ability-script.mjs 1501`) and Fribbels' `Sparxie.ts` (`vendor/hsr-optimizer/src/lib/conditionals/character/1500/Sparxie.ts`).
 * Elation, Fire, 160 energy. Punchline, Aha, Certified Banger and Elation Skills are `battle.elation`'s; nothing is copied here.
 *
 * Numbers (Lv10 -> the eidolon level): Basic 100% -> 110% (E3). Enhanced Basic ("Bloom!") 100% / 50% -> 110% / 55%, plus per Engagement
 * Farming (EF) 20% / 10% -> 22% / 11% (E3). Talent 40% / 20% and 20% per EF bounce -> 44% / 22% / 22% (E5), Ultimate's Elation 48% ->
 * 52.8% (E5). Elation Skill 50% AoE + 20 x 25% bounces -> 55% / 27.5% (E3 and E5). Energy: Basic +20, Bloom +40 (both +1 SP), Ultimate
 * costs 160 and gives +5, Elation Skill +5. EF gives no energy.
 *
 * Actions
 * - `basic`: the plain Basic ATK.
 * - `skill`: the whole livestream turn as ONE action (kind `basic`, "Using this ability is not considered as using a Skill"): EF until
 *   no Thrill and less than 1 Skill Point are left, at most 20, then Bloom!. The first EF is the Skill's own, so n EF cost n points.
 *   How many times a player farms is a choice; "as many as possible" is this kit's (design question, K-report).
 * - `ultimate`. The Elation Skill is used by Aha (Participant ID 144: Yao Guang 116 and the Trailblazer 120 go before her;
 *   https://honkai-star-rail.fandom.com/wiki/Elation_Skill).
 *
 * The gift (expected value). The text says "randomly"; the script draws from an urn without replacement with a forced Straight Fire after
 * a run of Unreal Bangers, with counts that could not be tied to its skill params ([20, 28, 3, 7, 4]). `STRAIGHT_FIRE_CHANCE` = 0.2 is
 * a player's measurement (37 of 193, https://www.youtube.com/watch?v=l_XF0MvPYQ4). Per EF: +0.4 Skill Points and +1.2 Punchline on
 * average, so fractions of a point build up; the farm loop compares the expected pool with 1 (a threshold on an expected value).
 * IN-GAME CHECK: the odds and the forced Straight Fire.
 *
 * Thrill is her own stand-in for Skill Points: spent first (assumed; IN-GAME CHECK), and "consuming Thrill is considered as consuming
 * Skill Points", so the kit announces it as `skillPointsChanged` with `before` = `after` (the team's points do not move) for whoever
 * counts consumption (her light cone, Tengoku@Livestream). Thrill has no cap (the script's stack limit is 9999).
 *
 * Ultimate, in the script's order: E4's Elation, then Punchline (2, plus 2 / 4 / 8 for 1 / 2 / 3+ Elation characters, plus 5 with E4),
 * then Thrill (1 / 1 / 4), then the damage.
 *
 * E1: +5 Punchline after every Aha turn (regular or extra; the script listens for `OnListenElationTimeEnd`). E2: +2 Thrill and an extra
 * turn after every Aha turn; each Thrill consumed gives +10% CRIT DMG for 2 of her turns, up to 4 stacks sharing one duration, the turn
 * they are gained in not counted. IN-GAME CHECK: the countdown (the script names none).
 * E4: +36% Elation for 3 of her turns from the Ultimate. E6: RES PEN 20% is Fribbels'; the Elation Skill gets +1 bounce per whole
 * Punchline taken into account, 20 at most (40 in total).
 *
 * Ascension ("Faces of Elation * Hat Trick", whose text is missing from the game data; values from the script's params and Fribbels):
 * Elation Skill multiple x1.5 (x2.2 at level 2), and a Straight Fire gives 1 more Punchline per 10 Punchline held, up to 8. The team's
 * 15% / 20% DEF ignore is Fribbels', read from Aeon * Aha in the team. IN-GAME CHECK: the extra Punchline at level 2.
 *
 * Conditionals. `punchlineStacks` is `accounted` inside her own Elation Skill, else the Punchline held (her CRIT DMG trace and E1 read
 * it). During a fixed Aha turn the two differ, and the difference in the trace's CRIT DMG and E1's RES PEN is injected back.
 * `certifiedBangerStacks` is her Certified Banger; `certifiedBanger` is on while it is above 0.
 *
 * NOT MODELLED
 * - THE ULTIMATE'S MAIN HIT, (0.6 x Elation + 50% / 54%) of ATK. The kernel hit has no plain multiple (`elationAtkScaling`), so
 *   `Battle.attack` cannot price it. Only the Talent's Elation DMG of the Ultimate is dealt, so her damage is UNDERSTATED. With no
 *   Certified Banger the Ultimate deals nothing (and so counts no enemy as hit).
 * - The Technique's 50% ATK AoE (no Fribbels hit for it); its 2 Skill Points are given.
 * - Using the Ultimate in the middle of a livestream; choosing how often to farm.
 * - The urn and pity of the gifts (see above); two Sparxies are not considered.
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const BLOOM_ENERGY = 40
const ULT_ENERGY = 5
const ELATION_ENERGY = 5
const EF_MAX = 20
export const STRAIGHT_FIRE_CHANCE = 0.2
const STRAIGHT_FIRE_PUNCHLINE = 2
const STRAIGHT_FIRE_SKILL_POINTS = 2
const UNREAL_BANGER_PUNCHLINE = 1
const ASCEND_PUNCHLINE_PER_STEP = 10
const ASCEND_MAX_EXTRA = 8
const ASCEND_ELATION_SKILL: Record<number, number> = { 1: 1.5, 2: 2.2 }
const PARTICIPANT_ID = 144
const ELATION_BOUNCES = 20
const E6_MAX_BOUNCES = 20
const THRILL_PER_ELATION_SKILL = 2
const ULT_PUNCHLINE = 2
/** Trace B2 by the number of Elation characters (1, 2, 3 or more). */
const B2_PUNCHLINE = [2, 4, 8] as const
const B2_THRILL = [1, 1, 4] as const
const E1_PUNCHLINE = 5
const E2_THRILL = 2
const E2_MAX_STACKS = 4
const E2_TURNS = 2
const E4_PUNCHLINE = 5
const E4_TURNS = 3
const CD_PER_PUNCHLINE = 0.08
const CD_CAP = 0.8
const PEN_PER_PUNCHLINE = 0.015
const PEN_CAP = 0.15

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ADJACENT = 15
const TOUGHNESS_EF_BOUNCE = 15
const TOUGHNESS_ULT = 60
const TOUGHNESS_ELATION_AOE = 20
const TOUGHNESS_ELATION_BOUNCE = 5

const EPS = 1e-9

export const E2_MODIFIER = 'sparxie.e2_crit_dmg'
export const E4_MODIFIER = 'sparxie.e4_elation'

/** Ability multiples by eidolon (E3: Basic, Skill (EF) and Elation Skill; E5: Ultimate, Talent and Elation Skill). */
export function sparxieScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  const elationLevels = (l3 ? 1 : 0) + (l5 ? 1 : 0)
  return {
    basic: l3 ? 1.1 : 1.0,
    bloom: l3 ? 1.1 : 1.0,
    bloomAdjacent: l3 ? 0.55 : 0.5,
    farm: l3 ? 0.22 : 0.2,
    farmAdjacent: l3 ? 0.11 : 0.1,
    talentMain: l5 ? 0.44 : 0.4,
    talentAdjacent: l5 ? 0.22 : 0.2,
    talentBounce: l5 ? 0.22 : 0.2,
    ultElation: l5 ? 0.528 : 0.48,
    elationAoe: [0.5, 0.525, 0.55][elationLevels]!,
    elationBounce: [0.25, 0.2625, 0.275][elationLevels]!,
  }
}

export const Sparxie: Kit = {
  characterId: '1501',
  path: 'Elation',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, elation } = battle
    const me = self.key
    const e = self.eidolon
    const modifiers = timeline.modifiers
    const lv = levelsOf(self)
    const base = sparxieScalings(e)
    const basicRatio = lv.ratio('basic', '150101', 0)
    const bloomRatio = lv.ratio('basic', '150108', 0)
    const farmRatio = lv.ratio('skill', '150109', 3)
    const talent = (param: number) => lv.ratio('talent', '150104', param)
    const elationRatio = lv.ratio('elation', '150120', 1)
    const s = {
      basic: base.basic * basicRatio,
      bloom: base.bloom * bloomRatio,
      bloomAdjacent: base.bloomAdjacent * bloomRatio,
      farm: base.farm * farmRatio,
      farmAdjacent: base.farmAdjacent * farmRatio,
      talentMain: base.talentMain * talent(2),
      talentAdjacent: base.talentAdjacent * talent(3),
      talentBounce: base.talentBounce * talent(0),
      ultElation: base.ultElation * talent(1),
      elationAoe: base.elationAoe * elationRatio,
      elationBounce: base.elationBounce * elationRatio,
    }

    let thrill = 0
    /** What she is pricing right now, so `attackerState` sends the switches of that action. */
    let farmed: number | undefined
    let inElationSkill = false

    const downed = () => party.get(me).downed
    const elationCount = () => battle.members.filter((m) => m.kit.path === 'Elation').length
    const banger = () => elation.certifiedBanger(me)
    const e2Stacks = () => modifiers.get(me, E2_MODIFIER)?.stacks ?? 0
    const ascensionLevel = () => elation.ascension?.level ?? 0
    const canFarm = () => thrill >= 1 || battle.skillPoints >= 1 - EPS

    /** One point for an Engagement Farming: a Thrill first, else a team Skill Point. */
    const consume = () => {
      if (thrill >= 1) {
        thrill -= 1
        const points = battle.skillPoints
        timeline.bus.emit('skillPointsChanged', { by: me, amount: -1, before: points, after: points, overflow: 0 })
        if (e >= 2) {
          const stacks = Math.min(E2_MAX_STACKS, e2Stacks() + 1)
          modifiers.apply({ id: E2_MODIFIER, target: me, source: me, stacks, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
        }
      } else {
        battle.spendSkillPoints(1, me)
      }
    }

    /** The gift of one Engagement Farming, as its expected value. */
    const gift = () => {
      const p = STRAIGHT_FIRE_CHANCE
      const extra =
        ascensionLevel() > 0 ? Math.min(ASCEND_MAX_EXTRA, Math.floor(elation.punchline / ASCEND_PUNCHLINE_PER_STEP + EPS)) : 0
      battle.gainSkillPoints(p * STRAIGHT_FIRE_SKILL_POINTS, me)
      elation.gainPunchline(p * (STRAIGHT_FIRE_PUNCHLINE + extra) + (1 - p) * UNREAL_BANGER_PUNCHLINE, me)
    }

    /** Bloom!'s parts after `n` Engagement Farming: the ATK hit (kernel hit 0) and, with Certified Banger, the Talent's (hit 1). */
    const bloomParts = (n: number): HitPart[] => {
      const primary: UnitId = battle.primary
      const parts: HitPart[] = [
        {
          shape: 'blast',
          scaling: s.bloom + n * s.farm,
          adjacent: s.bloomAdjacent + n * s.farmAdjacent,
          hit: 0,
          toughness: TOUGHNESS_BASIC,
          adjacentToughness: TOUGHNESS_ADJACENT,
        },
      ]
      if (banger() > 0) {
        parts.push({ shape: 'blast', scaling: s.talentMain, adjacent: s.talentAdjacent, hit: 1 })
        const attacked = [primary, ...battle.adjacentEnemies(primary)]
        if (n > 0) {
          for (const target of attacked) {
            parts.push({
              shape: 'single',
              target,
              scaling: (s.talentBounce * n) / attacked.length,
              hit: 1,
              toughness: (TOUGHNESS_EF_BOUNCE * n) / attacked.length,
              random: { hits: n, chance: 1 / attacked.length, group: 'farm' },
            })
          }
        }
      }
      return parts
    }

    const livestream = () => {
      let n = 0
      while (n < EF_MAX && canFarm()) {
        consume()
        n += 1
        gift()
      }
      battle.gainSkillPoints(1, me)
      party.gainEnergy(me, BLOOM_ENERGY)
      farmed = n
      try {
        battle.attack({ attacker: me, ability: 'BASIC', parts: bloomParts(n) })
      } finally {
        farmed = undefined
      }
    }

    const ultimate = () => {
      party.setEnergy(me, 0)
      if (e >= 4) modifiers.apply({ id: E4_MODIFIER, target: me, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
      const tier = Math.min(3, elationCount()) - 1
      const b2 = lv.major(2)
      elation.gainPunchline(ULT_PUNCHLINE + (b2 ? B2_PUNCHLINE[tier]! : 0) + (e >= 4 ? E4_PUNCHLINE : 0), me)
      if (b2) thrill += B2_THRILL[tier]!
      battle.attack({
        attacker: me,
        ability: 'ULT',
        // Only the Talent's Elation hit can be priced (see NOT MODELLED). The toughness is the Ultimate's.
        parts: [
          banger() > 0
            ? { shape: 'aoe', scaling: s.ultElation, hit: 1, toughness: TOUGHNESS_ULT }
            : { shape: 'aoe', scaling: 0, hit: 0, toughness: TOUGHNESS_ULT },
        ],
      })
      party.gainEnergy(me, ULT_ENERGY)
    }

    const elationSkill = (use: ElationSkillUse) =>
      battle.performAction(me, 'elation_skill', 'elationSkill', () => {
        const multiplier = ASCEND_ELATION_SKILL[ascensionLevel()] ?? 1
        const e6 = e >= 6 ? Math.min(E6_MAX_BOUNCES, Math.floor(use.punchline + EPS)) : 0
        party.gainEnergy(me, ELATION_ENERGY)
        inElationSkill = true
        try {
          battle.attack({
            attacker: me,
            ability: 'ELATION_SKILL',
            parts: [
              { shape: 'aoe', scaling: s.elationAoe * multiplier, hit: 0, toughness: TOUGHNESS_ELATION_AOE },
              {
                shape: 'bounce',
                scaling: s.elationBounce * multiplier,
                hits: ELATION_BOUNCES + e6,
                hit: 0,
                toughness: TOUGHNESS_ELATION_BOUNCE,
              },
            ],
          })
        } finally {
          inElationSkill = false
        }
        thrill += THRILL_PER_ELATION_SKILL
      })

    timeline.bus.on('ahaInstantEnd', () => {
      if (downed()) return
      if (e >= 1) elation.gainPunchline(E1_PUNCHLINE, me)
      if (e >= 2) {
        thrill += E2_THRILL
        battle.grantExtraTurn(me)
      }
    })

    const traceCd = (punchline: number) => (lv.major(3) ? Math.min(CD_CAP, punchline * CD_PER_PUNCHLINE) : 0)
    const resPen = (punchline: number) => (e >= 1 ? Math.min(PEN_CAP, punchline * PEN_PER_PUNCHLINE) : 0)

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: canFarm,
          use: () => battle.performAction(me, 'enhanced_basic', 'basic', livestream),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () => battle.performAction(me, 'ultimate', 'ultimate', ultimate),
        },
      },

      quantities: {
        thrill: () => thrill,
        certified_banger: banger,
        e2_stacks: e2Stacks,
        e4_buff: () => modifiers.has(me, E4_MODIFIER),
      },

      elationSkill: { order: PARTICIPANT_ID, use: elationSkill },

      attackerState: () => {
        const held = elation.punchline
        const accounted = inElationSkill ? elation.accounted! : held
        const injected: InjectedBuff[] = []
        const cd = traceCd(held) - traceCd(accounted)
        const pen = resPen(held) - resPen(accounted)
        if (Math.abs(cd) > EPS) injected.push({ stat: 'CRIT_DMG', value: cd, target: 'self', label: 'Sparxie CRIT DMG by Punchline held' })
        if (Math.abs(pen) > EPS) injected.push({ stat: 'RES_PEN', value: pen, target: 'self', label: 'Sparxie E1 by Punchline held' })
        const conditionals: ConditionalValues = {
          enhancedBasic: farmed !== undefined,
          engagementFarmingStacks: farmed ?? 0,
          punchlineStacks: accounted,
          certifiedBangerStacks: banger(),
          certifiedBanger: banger() > 0,
          atkToElation: lv.major(1),
          punchlineCritDmg: lv.major(3),
          e1PunchlineResPen: true,
          e2ThrillStacks: e2Stacks(),
          e4UltElation: modifiers.has(me, E4_MODIFIER),
          e6ResPen: true,
        }
        return { characterConditionals: conditionals, injectedBuffs: injected }
      },

      teammateState: () => ({
        characterConditionals: {
          punchlineStacks: elation.punchline,
          punchlineCritDmg: !downed() && lv.major(3),
          e1PunchlineResPen: !downed() && e >= 1,
        },
      }),

      onBattleStart: ({ techniques }) => {
        if (techniques) battle.gainSkillPoints(2, me)
      },
    }
  },
}
