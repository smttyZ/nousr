import type { Battle, Member } from '../battle/battle'
import { PARTICIPANT_IDS } from '../battle/elation'
import type { UnitId } from '../engine/events'
import { EXTRA_ABILITY, type ExtraHit } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Yao Guang (1502), Elation, Physical, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1502`) and her
 * ability script (`ability-script.mjs 1502`). All damage multiples are priced by Fribbels (`Yaoguang.ts`).
 *
 * - Energy 180. Basic ATK (blast): +30 energy, +1 SP. Skill: +30 energy, -1 SP, deploys the Zone (3 turns, counted down
 *   at the start of her turns). Ultimate: costs 180, +5 energy, 5 Punchline, all allies' RES PEN up for 3 turns (each
 *   ally's own), and Aha takes an extra turn with a fixed 20 Punchline (40 at E1).
 * - Zone: all allies' Elation +20% of hers (22% at E3; E2: also +12% SPD and +16% Elation). After her Basic ATK or Skill
 *   while it is up, +3 Punchline (the script hangs that listener on the Zone's modifier, so the Skill that deploys it counts).
 * - Talent (Great Boon): while she holds Certified Banger, after an ally's attack (hers, a teammate's or a memosprite's; not a summon
 *   the game calls a battle event), one 20% Elation DMG instance (22% at E5) on 1 random hit target, and a second one if that ally
 *   consumed Skill Points in that action (script: OnListenBpChange sets a flag, OnAfterAction clears it; Thrill counts as Skill
 *   Points). It is the attacker's damage: its element, CRIT and Elation, or hers where hers is higher, with her Certified Banger. Priced
 *   as an extra hit (`ElationExtraHit`), so it is listed under EXTRA and E4's Elation Skill boost does not reach it.
 * - Elation Skill (Participant ID 116): +5 energy, Woe's
 *   Whisper on all enemies (3 of their turns, +16% DMG taken, applied before the damage per the script), 100% on all
 *   enemies then 5 bounces of 20%, then +1 SP (trace B2). E6 doubles both multiples.
 * - Trace B3: her Certified Banger lasts 3 turns instead of 2.
 * - The Elation the Zone shares, and Great Boon's comparison, use her live Elation from the kernel, light cone, sets and buffs included,
 *   read when an action starts. What others shared to her is not shared on.
 *
 * NOT MODELLED:
 * - E2's SPD for a memosprite summoned after the Zone was deployed.
 * - The Technique's destructible objects. Toughness of the Great Boon (it has none).
 *
 * IN-GAME CHECK notes mark readings neither the text nor the script settles.
 */

const MAX_ENERGY = 180

const BASIC_ENERGY = 30
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ELATION_ENERGY = 5

const ZONE_TURNS = 3
const ZONE_PUNCHLINE = 3
const ULT_PUNCHLINE = 5
const ULT_INSTANT_PUNCHLINE = 20
const E1_INSTANT_PUNCHLINE = 40
const RES_PEN_TURNS = 3
const B3_BANGER_TURNS = 3
const WOE_TURNS = 3
const BOUNCES = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_BASIC_ADJACENT = 15
const TOUGHNESS_ELATION_AOE = 60
const TOUGHNESS_ELATION_BOUNCE = 15

const E2_SPD = 0.12
const E2_ELATION = 0.16
/** Faces of Elation: Great Boon's multiplier +20% of the original per level of the path's ascension (Fribbels, Yaoguang.ts). */
const ASCENSION_BOON_PER_LEVEL = 0.2

export const YAO_GUANG_ZONE = 'yaoGuang.zone'
export const YAO_GUANG_RES_PEN = 'yaoGuang.res_pen'
export const YAO_GUANG_WOE = 'yaoGuang.woes_whisper'
const ZONE_SPD = 'yaoGuang.zone_spd'

const GREAT_BOON = 'yaoGuang.great_boon'

/** Ability multiples and buffs at the maximum level of the eidolon (E3: Skill, Basic, Elation Skill; E5: Ultimate, Talent, Elation Skill). */
export function yaoGuangScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 0.99 : 0.9,
    basicAdjacent: eidolon >= 3 ? 0.33 : 0.3,
    zoneShare: eidolon >= 3 ? 0.22 : 0.2,
    resPen: eidolon >= 5 ? 0.22 : 0.2,
    boon: eidolon >= 5 ? 0.22 : 0.2,
    elationAoe: eidolon >= 5 ? 1.1 : eidolon >= 3 ? 1.05 : 1,
    elationBounce: eidolon >= 5 ? 0.22 : eidolon >= 3 ? 0.21 : 0.2,
  }
}

export const YaoGuang: Kit = {
  characterId: '1502',
  path: 'Elation',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, elation } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = yaoGuangScalings(e)
    const elationRatio = (param: number) => lv.ratio('elation', '150220', param)
    const s = {
      basic: base.basic * lv.ratio('basic', '150201', 0),
      basicAdjacent: base.basicAdjacent * lv.ratio('basic', '150201', 1),
      boon: base.boon * lv.ratio('talent', '150204', 0),
      elationAoe: base.elationAoe * elationRatio(1) * (e >= 6 ? 2 : 1),
      elationBounce: base.elationBounce * elationRatio(5) * (e >= 6 ? 2 : 1),
    }
    const zoneShareDelta = lv.delta('skill', '150202', 1)
    const resPenDelta = lv.delta('ult', '150203', 1)
    const instantPunchline = e >= 1 ? E1_INSTANT_PUNCHLINE : ULT_INSTANT_PUNCHLINE

    if (lv.major(3)) elation.setBangerTurns(me, B3_BANGER_TURNS)

    /** True while the extra Aha turn of her Ultimate is running: Fribbels' `yaoguangAhaInstant` (the fixed count, and E4). */
    let inOwnInstant = false
    /** Her Elation as the kernel last priced it: all of it, and what she can share. */
    let live = { all: 0, own: 0 }
    const readElation = () => {
      const { ELATION = 0, SHARED_ELATION = 0 } = battle.combatStats(me)
      live = { all: ELATION, own: ELATION - SHARED_ELATION }
    }
    /** Skill Points the ally acting now has consumed. */
    const consumed = new Map<UnitId, number>()

    const zoneUp = () => timeline.modifiers.has(me, YAO_GUANG_ZONE)
    const banger = () => elation.certifiedBanger(me)
    const resPenOn = (unit: UnitId) => timeline.modifiers.has(unit, YAO_GUANG_RES_PEN)
    const woeOn = (enemy: UnitId) => timeline.modifiers.has(enemy, YAO_GUANG_WOE)

    const shared = () => ({
      skillZoneActive: zoneUp(),
      yaoguangAhaInstant: inOwnInstant,
      e1DefPen: true,
      e2ZoneSpdBuff: true,
      e6Merrymaking: true,
    })

    const deployZone = () => {
      timeline.modifiers.apply({ id: YAO_GUANG_ZONE, target: me, source: me, duration: { turns: ZONE_TURNS, tick: 'turnStart' } })
      if (e < 2) return
      for (const member of battle.members) {
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
          if (timeline.has(unit)) timeline.modifiers.apply({ id: ZONE_SPD, target: unit, source: me, spdPct: E2_SPD })
        }
      }
    }
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id !== YAO_GUANG_ZONE || modifier.target !== me) return
      for (const member of battle.members) {
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) timeline.modifiers.remove(unit, ZONE_SPD)
      }
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) timeline.modifiers.remove(me, YAO_GUANG_ZONE)
    })

    const zonePunchline = () => {
      if (zoneUp()) elation.gainPunchline(ZONE_PUNCHLINE, me)
    }

    timeline.bus.on('ahaInstantStart', ({ by, extra }) => {
      inOwnInstant = extra && by === me
    })
    timeline.bus.on('ahaInstantEnd', () => {
      inOwnInstant = false
    })

    timeline.bus.on('actionStarted', ({ actor }) => {
      consumed.set(actor, 0)
      if (!battle.party.get(me).downed) readElation()
    })
    timeline.bus.on('skillPointsChanged', ({ by, amount }) => {
      if (by !== undefined && amount < 0) consumed.set(by, (consumed.get(by) ?? 0) - amount)
    })

    const greatBoon = (): ExtraHit[] =>
      banger() > 0 ? [{ id: GREAT_BOON, damageType: 'ELATION', multiple: 1, punchline: banger(), minElation: live.all }] : []

    // Great Boon: a bare attack, "not considered as using 1 instance of attack".
    // IN-GAME CHECK: the random target is read as uniform over the enemies the attack hit.
    timeline.bus.on('actionUsed', (action) => {
      if (action.kind === 'trigger' || action.summon !== undefined || action.enemiesHit.length === 0 || !(banger() > 0)) return
      const attacker = action.owner ?? action.actor
      const times = (consumed.get(action.actor) ?? 0) > 0 ? 2 : 1
      const multiple = s.boon * (1 + ASCENSION_BOON_PER_LEVEL * (elation.ascension?.level ?? 0))
      const total = action.enemiesHit.reduce((sum, enemy) => sum + action.hitChance[enemy]!, 0)
      const hit = battle.extraHitIndex(attacker, GREAT_BOON)
      battle.attack({
        attacker,
        ability: EXTRA_ABILITY,
        parts: action.enemiesHit.map((target) => {
          const chance = action.hitChance[target]! / total
          return { shape: 'single' as const, target, scaling: multiple * times * chance, hit, random: { hits: times, chance, group: 'boon' } }
        }),
      })
    })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{
                  shape: 'blast',
                  scaling: s.basic,
                  adjacent: s.basicAdjacent,
                  hit: 0,
                  toughness: TOUGHNESS_BASIC,
                  adjacentToughness: TOUGHNESS_BASIC_ADJACENT,
                }],
              })
              zonePunchline()
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              deployZone()
              zonePunchline()
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              for (const member of battle.members) {
                if (battle.party.get(member.key).downed) continue
                timeline.modifiers.apply({
                  id: YAO_GUANG_RES_PEN,
                  target: member.key,
                  source: me,
                  duration: { turns: RES_PEN_TURNS, tick: 'turnEnd' },
                })
              }
              elation.gainPunchline(ULT_PUNCHLINE, me)
              elation.grantFixedInstant({ punchline: instantPunchline, by: me })
              battle.party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      elationSkill: {
        order: PARTICIPANT_IDS['1502']!,
        use: () =>
          battle.performAction(me, 'elation_skill', 'elationSkill', () => {
            battle.party.gainEnergy(me, ELATION_ENERGY)
            for (const enemy of battle.enemies.ids) {
              battle.applyDebuff({ id: YAO_GUANG_WOE, target: enemy, source: me, duration: { turns: WOE_TURNS, tick: 'turnEnd' } })
            }
            battle.attack({
              attacker: me,
              ability: 'ELATION_SKILL',
              parts: [
                { shape: 'aoe', scaling: s.elationAoe, hit: 0, toughness: TOUGHNESS_ELATION_AOE },
                { shape: 'bounce', scaling: s.elationBounce, hits: BOUNCES, hit: 0, toughness: TOUGHNESS_ELATION_BOUNCE },
              ],
            })
            if (lv.major(2)) battle.gainSkillPoints(1)
          }),
      },

      quantities: {
        zone: () => zoneUp(),
        certified_banger: () => banger(),
      },

      attackerState: (enemy) => ({
        extraHits: greatBoon(),
        injectedBuffs: [
          ...(zoneUp() ? levelBuff('ELATION', zoneShareDelta * live.own, 'self', 'Yao Guang Zone Elation') : []),
          ...(resPenOn(me) ? levelBuff('RES_PEN', resPenDelta, 'team', 'Yao Guang Ultimate RES PEN') : []),
          // Fribbels applies trace B2's CRIT DMG with no switch.
          ...(lv.major(2) ? [] : [{ stat: 'CRIT_DMG' as const, value: -0.6, target: 'self' as const, label: 'Yao Guang trace B2 locked' }]),
        ],
        characterConditionals: {
          ...shared(),
          punchlineStacks: elation.accounted ?? 0,
          certifiedBangerStacks: banger(),
          // Great Boon goes through `extraHits`, so Fribbels' own copy of it stays off.
          certifiedBanger: false,
          ultResPenBuff: resPenOn(me),
          woesWhisperVulnerability: woeOn(enemy),
          traceSpdElation: lv.major(1),
        },
      }),

      teammateState: (attacker, enemy) => ({
        extraHits: greatBoon(),
        injectedBuffs: [
          ...(zoneUp() ? levelBuff('ELATION', zoneShareDelta * live.own, 'team', 'Yao Guang Zone Elation') : []),
          ...(resPenOn(attacker.key) ? levelBuff('RES_PEN', resPenDelta, 'team', 'Yao Guang Ultimate RES PEN') : []),
        ],
        characterConditionals: {
          ...shared(),
          certifiedBanger: false,
          consumesSkillPoints: false,
          teammateCertifiedBangerStacks: banger(),
          teammateElationValue: live.own,
          ultResPenBuff: resPenOn(attacker.key),
          woesWhisperVulnerability: woeOn(enemy),
        },
      }),

      onBattleStart: ({ techniques }) => {
        // Technique: the Skill is used once at the start of battle without a Skill Point. It is a Skill cast in the script,
        // so it gives the Skill's energy and, with the Zone up, its Punchline.
        // IN-GAME CHECK: whether the technique's cast gives the 30 energy and 3 Punchline.
        if (!techniques) return
        battle.party.gainEnergy(me, SKILL_ENERGY)
        deployZone()
        zonePunchline()
      },
    }
  },
}
