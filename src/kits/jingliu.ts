import type { Battle, HitPart, Member } from '../battle/battle'
import { FROZEN } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { attackedChance } from '../equipment/attackedChance'
import { levelBuff, levelsOf } from '../levels/levels'
import type { InjectedBuff } from '../kernel/types'
import type { Kit, KitInstance } from './kit'

/**
 * Jingliu (1212), buffed ("Nova Flare") version 1, from the in-game text (`node tools/gamedata/kit-text.mjs 1212 --version 1`).
 * Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1200/JingliuB1.ts. Ability script: `ability-script.mjs 1212 --version 1`.
 * Destruction, Ice, Max Energy 140. Everything she deals scales on Max HP. Values are E0 (E3 / E5 in brackets).
 *
 * - Basic ATK: 50% (55%), +20 energy, +1 SP. Not available in Spectral Transmigration.
 * - Skill: -1 SP, 150% (165%), 1 Syzygy (script: gained before the damage), +20 energy, +15 more (B2).
 * - Enhanced Skill (only Skill in the state, no SP): 150% / 75% (165% / 82.5%) blast, -1 Syzygy, +30 energy, +8 (B2).
 * - Ultimate (140, +5): 180% / 90% (198% / 99%) blast, then 1 Syzygy.
 * - Talent: at 2 Syzygy she enters Spectral Transmigration (an inserted `spectral_transmigration` action of kind `trigger`):
 *   Syzygy +1 (limit 4), action advanced 100%, CRIT Rate +50% (52%). Her attacks in the state first consume 5% Max HP of every
 *   other ally (not below 1 HP). HP loss of any ally in the state: 1 Moonlight (max 5), CRIT DMG +44% (48.4%) each. Every 20 HP
 *   losses (counted from the start of the battle, in the state or not; script) give 1 Syzygy. An enemy attack counts once per
 *   ally it takes HP from. The state ends when Syzygy is 0 and no Ultimate of hers is used first: the script waits for queued
 *   Ultimates (OnListenAllowAction, unused Ultimate count), so here it ends at the turn's end, after that turn's Ultimate window.
 * - B1: in the state Effect RES +35%, Ultimate DMG +20%. B2: above. B3 (Frost Wraith): a gain of Syzygy above the limit makes her
 *   next attack ignore 25% DEF. The script adds the effect only when the count would go OVER the limit (2 outside the state, 4 or 5
 *   inside), not when it reaches it; the text does not settle it.
 * - E1: Ultimate and Enhanced Skill: CRIT DMG +36% for 1 turn and one more 80% Max HP hit on the primary target.
 *   E2: after an Ultimate the next Enhanced Skill deals +80%. E4: each Moonlight +20% CRIT DMG more. E6: limit 5, +2 Syzygy on
 *   entering, Ice RES PEN +30% in the state.
 * - Technique: +15 energy, 1 Syzygy, all enemies Frozen for 1 turn.
 *
 * Expected value: an enemy's single-target attack takes HP from an ally with that ally's share of aggro, so Moonlight and the
 * 20-loss count move by that chance and can be fractions (the threshold is read on the expected count). Damage moved by a
 * redirect (Fu Xuan) or borne by a backup counts for the ally that loses it, once per attack. A fully shielded hit takes no HP
 * and counts nothing.
 *
 * IN-GAME CHECK: Frost Wraith: does reaching the limit give the DEF ignore, or only a gain past it (read: only past it).
 * IN-GAME CHECK: the 20-loss count runs outside the state too and gives Syzygy there (script; read as yes).
 * IN-GAME CHECK: an Ultimate used with 0 Syzygy right after the last Enhanced Skill keeps her in the state (script; read as yes).
 *
 * NOT MODELLED:
 * - The Technique's attack and the 80% Max HP Additional DMG at the start of a Frozen enemy's turn.
 * - The Technique's Freeze against an enemy with Control RES (game: the chance is lowered, not zero).
 * - Effect RES (allies carry no debuffs).
 * - When an enemy attack gives her the second Syzygy, she enters at the end of that enemy's turn, after its Ultimate window (the
 *   game enters as soon as the attack is over).
 */

const ID = '1212'
const MAX_ENERGY = 140
const BASIC_ENERGY = 20
const SKILL_ENERGY = 20
const ENHANCED_ENERGY = 30
const ULT_ENERGY = 5
const B2_SKILL_ENERGY = 15
const B2_ENHANCED_ENERGY = 8
const TECHNIQUE_ENERGY = 15

const OUTSIDE_LIMIT = 2
const STATE_LIMIT = 4
const E6_LIMIT_BONUS = 1
const E6_ENTRY_BONUS = 2
const ENTER_AT = 2
const CONSUME_SHARE = 0.05
const MOONLIGHT_MAX = 5
const LOSSES_PER_SYZYGY = 20
const E1_EXTRA = 0.8

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ENHANCED = 60
const TOUGHNESS_ENHANCED_ADJACENT = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_ULT_ADJACENT = 60
/** The script's hit splits (HitSplitRatio). */
const BASIC_HITS = [0.3, 0.7]
const ENHANCED_HITS = [0.1, 0.1, 0.1, 0.2, 0.5]
const EPSILON = 1e-9

export const JINGLIU_E1_BUFF = 'jingliu.e1'

export function jingliuScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e5 ? 0.55 : 0.5,
    skill: e5 ? 1.65 : 1.5,
    enhanced: e5 ? 1.65 : 1.5,
    enhancedAdjacent: e5 ? 0.825 : 0.75,
    ult: e3 ? 1.98 : 1.8,
    ultAdjacent: e3 ? 0.99 : 0.9,
    critRate: e3 ? 0.52 : 0.5,
    moonlightCritDmg: e3 ? 0.484 : 0.44,
  }
}

export const Jingliu: Kit = {
  characterId: ID,
  path: 'Destruction',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [1],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = jingliuScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '1121201', 0),
      skill: max.skill * lv.ratio('skill', '1121202', 0),
      enhanced: max.enhanced * lv.ratio('skill', '1121209', 0),
      enhancedAdjacent: max.enhancedAdjacent * lv.ratio('skill', '1121209', 2),
      ult: max.ult * lv.ratio('ult', '1121203', 0),
      ultAdjacent: max.ultAdjacent * lv.ratio('ult', '1121203', 2),
    }
    /** Fribbels applies the talent at the maximum level; these are the differences to the member's (K15a). */
    const critRateDelta = lv.delta('talent', '1121204', 6)
    const moonlightDelta = lv.delta('talent', '1121204', 2)

    let syzygy = 0
    let state = false
    let entering = false
    let moonlight = 0
    let losses = 0
    let frostWraith = false
    let enhancedBoost = false

    const alive = () => !party.get(me).downed
    const limit = () => (state ? STATE_LIMIT + (e >= 6 ? E6_LIMIT_BONUS : 0) : OUTSIDE_LIMIT)

    const gainSyzygy = (n: number) => {
      if (syzygy + n > limit() && lv.major(3)) frostWraith = true
      syzygy = Math.min(limit(), syzygy + n)
    }

    // ---------------------------------------------------------------- the state

    const enter = () => {
      if (entering || state || syzygy < ENTER_AT || !alive()) return
      entering = true
      battle.performAction(me, 'spectral_transmigration', 'trigger', () => {
        const gained = syzygy + 1 + (e >= 6 ? E6_ENTRY_BONUS : 0)
        state = true
        syzygy = 0
        gainSyzygy(gained)
        timeline.advance(me, 1)
      })
      entering = false
    }

    const exit = () => {
      if (!state || syzygy > 0) return
      state = false
      moonlight = 0
    }

    /** The entry is an inserted ability: it waits for the action in progress to finish. */
    const flush = () => {
      if (battle.actionSerialInProgress === undefined) enter()
    }

    // Her Syzygy only reaches 0 on her own turn, so the turn's end is where the state ends. Follow-Up ATKs that answer her attack
    // must not end it first: her Ultimate can still follow inside the turn.
    timeline.bus.on('actionUsed', () => flush(), { priority: -100 })
    timeline.bus.on('turnStart', () => {
      exit()
      flush()
    })
    timeline.bus.on('turnEnd', () => {
      exit()
      flush()
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      state = false
      syzygy = 0
      moonlight = 0
      frostWraith = false
      enhancedBoost = false
    })

    // ---------------------------------------------------------------- HP losses

    /** An ally's HP loss counts `chance` times (1 for HP it spends). */
    const countLoss = (chance: number) => {
      if (!(chance > 0) || !alive()) return
      if (state) moonlight = Math.min(MOONLIGHT_MAX, moonlight + chance)
      losses += chance
      while (losses >= LOSSES_PER_SYZYGY - EPSILON) {
        losses = Math.max(0, losses - LOSSES_PER_SYZYGY)
        gainSyzygy(1)
      }
    }

    /** Allies whose HP the attack in progress has taken, who else loses HP for them, and the chance already counted. */
    const bled = new Set<UnitId>()
    const bearers = new Map<UnitId, Set<UnitId>>()
    const counted = new Map<UnitId, number>()
    const bears = (from: UnitId, to: UnitId) => bearers.set(from, (bearers.get(from) ?? new Set()).add(to))
    timeline.bus.on('enemyAttack', () => {
      bled.clear()
      bearers.clear()
      counted.clear()
    })
    timeline.bus.on('damageRedirected', ({ from, to }) => bears(from, to))
    timeline.bus.on('hpBorne', ({ unit, by, cause }) => {
      if (cause === 'damage') bears(unit, by)
    })
    timeline.bus.on('hpLost', ({ unit, cause }) => {
      if (cause === 'consume') countLoss(1)
      else bled.add(unit)
    })
    timeline.bus.on('allyHit', (hit) => {
      const chance = attackedChance(battle, hit)
      for (const target of [hit.unit, ...(bearers.get(hit.unit) ?? [])]) {
        if (!bled.has(target)) continue
        const before = counted.get(target) ?? 0
        const after = 1 - (1 - before) * (1 - chance)
        counted.set(target, after)
        countLoss(after - before)
      }
      bearers.delete(hit.unit)
    })

    // ---------------------------------------------------------------- actions

    /** "When Jingliu uses an attack in the Spectral Transmigration state", before the attack (script: OnBeforeSkillUse). */
    const consumeAllies = () => {
      if (!state) return
      for (const id of party.alive()) {
        if (id !== me && !party.isDeparted(id)) party.consumeHp(id, CONSUME_SHARE * party.get(id).maxHp, me)
      }
    }

    const attack = (ability: string, parts: HitPart[]) => {
      battle.attack({ attacker: me, ability, parts })
      frostWraith = false
    }

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        attack('BASIC', [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_HITS }])
      })

    const flash = () =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY + (lv.major(2) ? B2_SKILL_ENERGY : 0))
        gainSyzygy(1)
        attack('SKILL', [{ shape: 'single', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }])
      })

    const startE1 = () => {
      if (e >= 1) timeline.modifiers.apply({ id: JINGLIU_E1_BUFF, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    }

    /** E1's extra hit on the primary target, with the ability's own buffs. */
    const e1Hit = (): HitPart[] => (e >= 1 ? [{ shape: 'single', scaling: E1_EXTRA, hit: 0 }] : [])

    const moon = () =>
      battle.performAction(me, 'moon_on_glacial_river', 'skill', () => {
        consumeAllies()
        startE1()
        attack('SKILL', [
          { shape: 'single', scaling: s.enhanced, hit: 0, toughness: TOUGHNESS_ENHANCED, toughnessHits: ENHANCED_HITS },
          ...battle.adjacentEnemies(battle.primary).map((target): HitPart => ({
            shape: 'single', target, scaling: s.enhancedAdjacent, hit: 0, toughness: TOUGHNESS_ENHANCED_ADJACENT, toughnessHits: ENHANCED_HITS,
          })),
          ...e1Hit(),
        ])
        syzygy = Math.max(0, syzygy - 1)
        enhancedBoost = false
        party.gainEnergy(me, ENHANCED_ENERGY + (lv.major(2) ? B2_ENHANCED_ENERGY : 0))
      })

    const ultimate = () =>
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
        party.gainEnergy(me, ULT_ENERGY)
        consumeAllies()
        startE1()
        attack('ULT', [
          { shape: 'blast', scaling: s.ult, adjacent: s.ultAdjacent, hit: 0, toughness: TOUGHNESS_ULT, adjacentToughness: TOUGHNESS_ULT_ADJACENT },
          ...e1Hit(),
        ])
        gainSyzygy(1)
        if (e >= 2) enhancedBoost = true
      })

    const buffs = (): InjectedBuff[] => {
      if (!state) return []
      return [
        ...levelBuff('CRIT_RATE', critRateDelta, 'self', 'Jingliu Crescent Transmigration'),
        ...levelBuff('CRIT_DMG', moonlightDelta * moonlight, 'self', 'Jingliu Moonlight'),
        // B1 locked: Fribbels ties the Ultimate DMG +20% to the state, so it is taken off again.
        ...(lv.major(1) ? [] : [{ stat: 'DMG_PERCENT', value: -0.2, target: 'self', damageType: 'ULT', label: 'Jingliu B1 locked' } as const]),
      ]
    }

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => !state, use: basic },
        skill: { kind: 'skill', canUse: () => state || battle.skillPoints >= 1, use: () => (state ? moon() : flash()) },
        ultimate: { kind: 'ultimate', canUse: () => party.get(me).energy >= MAX_ENERGY - EPSILON, use: ultimate },
      },

      quantities: {
        transmigration: () => state,
        syzygy: () => syzygy,
        moonlight: () => moonlight,
        frost_wraith: () => frostWraith,
      },

      attackerState: () => ({
        characterConditionals: {
          talentEnhancedState: state,
          maxSyzygyDefPen: frostWraith,
          moonlightStacks: state ? moonlight : 0,
          e1Buffs: timeline.modifiers.has(me, JINGLIU_E1_BUFF),
          e2SkillDmgBuff: enhancedBoost,
          e4MoonlightCdBuff: state,
          e6ResPen: state,
        },
        injectedBuffs: buffs(),
      }),

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        party.gainEnergy(me, TECHNIQUE_ENERGY)
        gainSyzygy(1)
        if (enemies.profile.controlRes > 0) return
        for (const enemy of enemies.ids) {
          battle.applyDebuff({ id: FROZEN, target: enemy, source: me, duration: { turns: 1, tick: 'turnEnd' } })
          enemies.freeze(enemy)
        }
      },
    }
  },
}
