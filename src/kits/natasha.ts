import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import { attackedChance } from '../equipment/attackedChance'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Natasha (1105), Abundance, Physical, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1105`) and her ability script
 * (`ability-script.mjs 1105`). Fribbels (`Natasha.ts`) prices the Basic ATK and the Skill and Ultimate heals. Ability levels are the
 * eidolon's (E3: Skill and Basic ATK up; E5: Ultimate and Talent up).
 *
 * - Basic ATK: 100% (110%) ATK, one enemy, toughness 30, +20 energy, +1 Skill Point. E6: plus 40% of her Max HP.
 * - Skill: -1 SP, +30 energy. Heals one ally for 10.5% (11.2%) Max HP + 280 (311.5), then 7.2% (7.68%) + 192 (213.6) at the start of
 *   each of its turns for 2 turns (B3: 3). The heal over time keeps her Max HP and Outgoing Healing of the cast (script
 *   `UseSnapshotEntity`); using it again replaces it.
 * - Ultimate (90, then +5): heals all allies for 13.8% (14.72%) Max HP + 368 (409.4). E2: first, each ally at 30% HP or less gets a
 *   heal over time of 6% + 160 at the start of its next turn (script order: chosen before the Ultimate's heal).
 * - Talent: Outgoing Healing +50% (55%) on a heal to an ally at 30% HP or less, read per heal, ticks included. Fribbels has no
 *   switch for it, so the kit adds it to the multiplier.
 * - B2: Outgoing Healing +10% (Fribbels; taken off when the trace is locked).
 * - E1: once a battle, after she is attacked with 30% HP or less, she heals herself for 15% Max HP + 400. E4: +5 energy after she is
 *   attacked, at the chance the attack hit her.
 * - Technique: all enemies Weakened for 1 turn. Its attack is technique damage, which stays out.
 *
 * IN-GAME CHECK:
 * - Whether an extra turn ticks the heals over time (read as yes, as the engine ticks durations on extra turns).
 *
 * NOT MODELLED: the dispel of B1 (allies carry no debuffs), Weaken's 30% less damage from enemies (the debuff is applied, but enemy
 * damage does not shrink), the Technique's attack and its toughness, the Talent's extra healing on a heal a light cone makes for her
 * (Night of Fright's, for one: that module applies only the Outgoing Healing in her combat stats).
 */

const MAX_ENERGY = 90
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const E4_ENERGY = 5
const HOT_TURNS = 2
const B3_TURNS = 1
const E2_TURNS = 1
const E6_HP = 0.4
const LOW_HP = 0.3
const B2_OHB = 0.1
const E1_HEAL = { pct: 0.15, flat: 400 }
const E2_HEAL = { pct: 0.06, flat: 160 }
const TOUGHNESS_BASIC = 30
const WEAKEN_TURNS = 1

const EPSILON = 1e-9

export const WEAKEN = 'natasha.weaken'

/** Ability numbers by eidolon (in-game Lv6/7 and Lv10/12 lines). Heals are a share of her Max HP plus a flat amount. */
export function natashaScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1,
    skill: e3 ? { pct: 0.112, flat: 311.5 } : { pct: 0.105, flat: 280 },
    hot: e3 ? { pct: 0.0768, flat: 213.6 } : { pct: 0.072, flat: 192 },
    ult: e5 ? { pct: 0.1472, flat: 409.4 } : { pct: 0.138, flat: 368 },
    talent: e5 ? 0.55 : 0.5,
  }
}

interface OverTime {
  turns: number
  /** The heal before the Talent, taken at the cast. */
  base: number
  multiplier: number
}

export const Natasha: Kit = {
  characterId: '1105',
  path: 'Abundance',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = natashaScalings(e)
    const skillParam = (param: number, max: number) => max * lv.ratio('skill', '110502', param)
    const ultParam = (param: number, max: number) => max * lv.ratio('ult', '110503', param)
    const s = {
      basic: base.basic * lv.ratio('basic', '110501', 0),
      skill: { pct: skillParam(0, base.skill.pct), flat: skillParam(3, base.skill.flat) },
      hot: { pct: skillParam(1, base.hot.pct), flat: skillParam(4, base.hot.flat) },
      ult: { pct: ultParam(0, base.ult.pct), flat: ultParam(1, base.ult.flat) },
      talent: base.talent * lv.ratio('talent', '110504', 1),
    }
    const hotTurns = HOT_TURNS + (lv.major(3) ? B3_TURNS : 0)

    const hots = new Map<UnitId, OverTime>()
    /** E2's heals over time: a separate effect from the Skill's. */
    const e2Hots = new Map<UnitId, OverTime>()
    let e1Used = false

    const standing = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    const present = (unit: UnitId) => standing(unit) && !party.isDeparted(unit)
    const allies = (): UnitId[] => party.alive().filter((u) => battle.isAlly(u) && !party.isDeparted(u))
    const low = (unit: UnitId) => party.get(unit).hp <= LOW_HP * party.get(unit).maxHp + EPSILON

    // ---------------------------------------------------------------- heals

    /** The kernel's Outgoing Healing multiplier on one of its heal hits. */
    const multiplier = (ability: 'SKILL_HEAL' | 'ULT_HEAL'): number => {
      const from = ability === 'SKILL_HEAL' ? base.skill : base.ult
      const hp = battle.combatStats(me).HP
      return battle.healAmount(me, ability) / (from.pct * hp + from.flat) - (lv.major(2) ? 0 : B2_OHB)
    }
    const amount = (part: { pct: number, flat: number }) => part.pct * battle.combatStats(me).HP + part.flat
    const give = (target: UnitId, healBase: number, mult: number) => {
      if (standing(target)) party.heal(target, healBase * (mult + (low(target) ? s.talent : 0)), me)
    }

    timeline.bus.on('turnStart', (turn) => {
      for (const map of [hots, e2Hots]) {
        const hot = map.get(turn.unit)
        if (hot === undefined) continue
        give(turn.unit, hot.base, hot.multiplier)
        hot.turns -= 1
        if (hot.turns <= 0) map.delete(turn.unit)
      }
    })
    const drop = (unit: UnitId) => {
      hots.delete(unit)
      e2Hots.delete(unit)
    }
    timeline.bus.on('unitDowned', ({ unit }) => drop(unit))
    timeline.bus.on('memospriteRemoved', ({ unit }) => drop(unit))

    // ---------------------------------------------------------------- attacked: E1, E4

    if (e >= 1) {
      timeline.bus.on('allyHit', (hit) => {
        if (hit.unit !== me || !(hit.hits > 0) || !standing(me)) return
        if (e >= 4) party.gainEnergy(me, E4_ENERGY * attackedChance(battle, hit))
        if (!e1Used && low(me)) {
          e1Used = true
          give(me, amount(E1_HEAL), multiplier('SKILL_HEAL'))
        }
      })
    }

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        let scaling = s.basic
        if (e >= 6) {
          // The kernel's hit adds its two multiples together (ATK at the maximum level, then Max HP): keep the mix.
          const { ATK, HP } = battle.combatStats(me)
          scaling = ((base.basic + E6_HP) * (s.basic * ATK + E6_HP * HP)) / (base.basic * ATK + E6_HP * HP)
        }
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling, hit: 0, toughness: TOUGHNESS_BASIC }] })
      })

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            if (target === undefined || !present(target)) throw new PolicyError(`Natasha ${me}: her Skill heals one ally, so the rule needs a standing "target"`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              const mult = multiplier('SKILL_HEAL')
              give(target, amount(s.skill), mult)
              hots.set(target, { turns: hotTurns, base: amount(s.hot), multiplier: mult })
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, Math.max(0, party.get(me).energy - MAX_ENERGY))
              if (e >= 2) {
                const mult = multiplier('SKILL_HEAL')
                for (const unit of allies()) if (low(unit)) e2Hots.set(unit, { turns: E2_TURNS, base: amount(E2_HEAL), multiplier: mult })
              }
              const mult = multiplier('ULT_HEAL')
              const healBase = amount(s.ult)
              for (const unit of allies()) give(unit, healBase, mult)
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        e1_ready: () => e >= 1 && !e1Used,
      },

      attackerState: () => ({}),
      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        for (const enemy of enemies.ids) battle.applyDebuff({ id: WEAKEN, target: enemy, source: me, duration: { turns: WEAKEN_TURNS, tick: 'turnEnd' } })
      },
    }
  },
}
