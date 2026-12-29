import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, TurnInfo, UnitId } from '../engine/events'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Luocha (1203), Abundance, Imaginary, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1203`) and his ability script
 * (`ability-script.mjs 1203`). Fribbels (`Luocha.ts`) prices his hits, his Skill and Talent heals and the E1 / E6 team buffs. Ability
 * levels are the eidolon's (E3: Skill and Basic ATK up; E5: Ultimate and Talent up).
 *
 * - Basic ATK: 100% (110%) ATK, one enemy, toughness 30 (hits 30/30/40), +20 energy, +1 Skill Point.
 * - Skill: -1 SP, +30 energy, heals one ally for 60% ATK + 800 (64% + 890), +1 Abyss Flower.
 * - Skill, triggered: when an ally loses HP, the ally with the lowest HP share is at 50% or less and no cooldown runs, the same effect
 *   on that ally at no SP cost (energy, Abyss Flower and E2 included: the script runs the Skill's own ability). Cooldown 2, counted at
 *   the start of his turns (script `Passive01_HealHPCD`, `ModifierPhase1End`). Logged as `auto_skill`, a `trigger`, not a Skill. It is
 *   only asked when HP drops (script `OnListenHPChange`): an ally still at 50% or less when the cooldown ends gets nothing until
 *   somebody loses HP again, and a drop during the cooldown is not remembered.
 * - Ultimate (100, then +5): E6's RES debuff, +1 Abyss Flower, 200% (216%) ATK to all, toughness 60 (script order).
 * - Talent: at 2 Abyss Flower the stacks are spent and the Zone opens for 2 turns, after the ability that gave the second stack (so
 *   that ability's own attack is outside it). No stacks are gained while the Zone is up (script: every gain is guarded by the Zone
 *   not being there; the text does not say). An ally that attacks is healed for 18% ATK + 240 (19.2% + 267), once per attack, at the
 *   chance the attack hit an enemy. It closes when Luocha is downed.
 * - B2: each such attack also heals every other ally for 7% ATK + 93.
 * - E1: all allies ATK +20% in the Zone (Fribbels). E2: a triggered or used Skill on an ally under 50% HP has Outgoing Healing +30%;
 *   otherwise the ally gets a Shield of 18% ATK + 240 for 2 turns. E4: enemies in the Zone are Weakened (a debuff on each, script
 *   status type) and deal 12% less, applied as a 12% damage reduction on every ally. E6: the Ultimate gives all enemies RES -20% for
 *   2 turns (Fribbels' switch).
 * - Technique: the Zone is open at the start of battle.
 *
 * IN-GAME CHECK:
 * - The Zone's 2 turns: the script names no countdown moment. Read as the end of Luocha's turns, the turn it opened in not counted.
 * - The Technique's Zone counts from the battle's start the same way (it covers his first two turns).
 * - E6's 2 turns count at the end of the enemy's turns.
 * - E2's Shield: its 2 turns count at the end of the ally's turns.
 * - The triggered Skill after an enemy attack is resolved at the end of that enemy's turn, not between two hits.
 * - Summon attacks (Lightning-Lord) heal nobody (a battle event has no HP and is not an "ally").
 *
 * NOT MODELLED: B1's dispel (allies carry no debuffs), B3's crowd-control resistance, the Ultimate's removal of enemy buffs (enemies
 * carry none), Luocha being crowd controlled (which stops the triggered Skill), the Technique's attack.
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

const FLOWERS = 2
const ZONE_TURNS = 2
const AUTO_COOLDOWN = 2
const AUTO_HP = 0.5
const B2_SHARE = 0.07
const B2_FLAT = 93
const E2_HP = 0.5
const E2_HEAL_BOOST = 0.3
const E2_SHIELD_SHARE = 0.18
const E2_SHIELD_FLAT = 240
const E2_SHIELD_TURNS = 2
const E4_REDUCTION = 0.12
const E6_TURNS = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ULT = 60
const BASIC_HITS = [0.3, 0.3, 0.4]
const EPSILON = 1e-9

export const ZONE = 'luocha.zone'
export const AUTO_CD = 'luocha.auto_skill_cooldown'
export const E2_SHIELD = 'luocha.e2_shield'
export const E4_WEAKEN = 'luocha.e4_weaken'
export const E6_RES = 'luocha.e6_res_down'
const E4_KEY = 'luocha.e4_weaken'

/** Ability multiples by eidolon (in-game Lv6/7 and Lv10/12 lines). */
export function luochaScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    ult: eidolon >= 5 ? 2.16 : 2,
  }
}

export const Luocha: Kit = {
  characterId: '1203',
  path: 'Abundance',
  element: 'Imaginary',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = luochaScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '120301', 0),
      ult: base.ult * lv.ratio('ult', '120303', 0),
    }

    let flowers = 0
    let hpDropped = false
    let flushing = false

    const standing = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    const allies = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter(standing)
    const zoneUp = () => modifiers.has(me, ZONE)

    // ---------------------------------------------------------------- heals

    const HEAL_ROWS = {
      SKILL_HEAL: { key: 'skill', skill: '120302', share: 0, flat: 1 },
      TALENT_HEAL: { key: 'talent', skill: '120304', share: 1, flat: 3 },
    } as const
    /** The kernel's heal (maximum level, Outgoing Healing in it) scaled by the member's level's formula. */
    const healOf = (ability: keyof typeof HEAL_ROWS): number => {
      const amount = battle.healAmount(me, ability)
      const row = HEAL_ROWS[ability]
      if (!lv.below(row.key)) return amount
      const atk = battle.combatStats(me).ATK
      const at = (level: number) => lv.value(row.key, row.skill, row.share, level) * atk + lv.value(row.key, row.skill, row.flat, level)
      return (amount * at(lv.level(row.key))) / at(lv.max(row.key))
    }

    // ---------------------------------------------------------------- the Zone

    const addFlower = () => {
      if (!zoneUp()) flowers = Math.min(FLOWERS, flowers + 1)
    }
    const deploy = () => {
      if (flowers < FLOWERS || zoneUp() || !standing(me)) return
      flowers = 0
      modifiers.apply({ id: ZONE, target: me, source: me, duration: { turns: ZONE_TURNS, tick: 'turnEnd' } })
    }

    const weaken = (unit: UnitId, on: boolean) => {
      if (party.has(unit)) party.setDamageReduction(unit, E4_KEY, on ? E4_REDUCTION : undefined)
    }
    if (e >= 4) {
      timeline.bus.on('modifierApplied', ({ modifier }) => {
        if (modifier.id !== ZONE || modifier.target !== me) return
        for (const enemy of enemies.ids) battle.applyDebuff({ id: E4_WEAKEN, target: enemy, source: me })
        for (const unit of allies()) weaken(unit, true)
      })
      timeline.bus.on('modifierRemoved', ({ modifier }) => {
        if (modifier.id !== ZONE || modifier.target !== me) return
        for (const enemy of enemies.ids) modifiers.remove(enemy, E4_WEAKEN)
        for (const unit of allies()) weaken(unit, false)
      })
      timeline.bus.on('memospriteAdded', ({ unit }) => {
        if (zoneUp()) weaken(unit, true)
      })
    }
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) modifiers.remove(me, ZONE)
    })

    // ---------------------------------------------------------------- the Skill's effect

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === E2_SHIELD && modifier.source === me && party.has(modifier.target)) party.setShield(modifier.target, E2_SHIELD, undefined)
    })

    const skillEffect = (target: UnitId) => {
      party.gainEnergy(me, SKILL_ENERGY)
      let boost = 1
      if (e >= 2) {
        const c = party.get(target)
        if (c.hp < E2_HP * c.maxHp - EPSILON) {
          const ohb = battle.combatStats(me).OHB
          boost = (1 + ohb + E2_HEAL_BOOST) / (1 + ohb)
        } else {
          modifiers.apply({ id: E2_SHIELD, target, source: me, duration: { turns: E2_SHIELD_TURNS, tick: 'turnEnd' } })
          party.setShield(target, E2_SHIELD, E2_SHIELD_SHARE * battle.combatStats(me).ATK + E2_SHIELD_FLAT, me)
        }
      }
      party.heal(target, healOf('SKILL_HEAL') * boost, me)
      addFlower()
    }

    // ---------------------------------------------------------------- the triggered Skill

    const lowest = (): UnitId | undefined => {
      let found: UnitId | undefined
      let ratio = Infinity
      for (const unit of allies()) {
        const c = party.get(unit)
        const share = c.hp / c.maxHp
        if (share < ratio - EPSILON) {
          ratio = share
          found = unit
        }
      }
      return found !== undefined && ratio <= AUTO_HP + EPSILON ? found : undefined
    }
    const flush = () => {
      if (flushing || !hpDropped) return
      hpDropped = false
      if (!standing(me) || party.isDeparted(me) || modifiers.has(me, AUTO_CD)) return
      const target = lowest()
      if (target === undefined) return
      flushing = true
      try {
        modifiers.apply({ id: AUTO_CD, target: me, source: me, duration: { turns: AUTO_COOLDOWN, tick: 'turnStart' } })
        battle.performAction(me, 'auto_skill', 'trigger', () => skillEffect(target))
        deploy()
      } finally {
        flushing = false
      }
    }
    timeline.bus.on('hpLost', ({ unit }) => {
      // The script asks for the cooldown at the moment HP drops: a drop while it runs is not remembered.
      if (battle.isAlly(unit) && !modifiers.has(me, AUTO_CD)) hpDropped = true
    })
    timeline.bus.on('turnStart', (_turn: TurnInfo) => flush())
    timeline.bus.on('turnEnd', () => flush())

    // ---------------------------------------------------------------- Talent: heals on attack

    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      if (zoneUp() && action.kind !== 'trigger' && action.summon === undefined && battle.isAlly(action.actor)) {
        let miss = 1
        for (const enemy of action.enemiesHit) miss *= 1 - (action.hitChance[enemy] ?? 0)
        const chance = 1 - miss
        if (chance > EPSILON) {
          if (standing(action.actor)) party.heal(action.actor, healOf('TALENT_HEAL') * chance, me)
          if (lv.major(2)) {
            const stats = battle.combatStats(me)
            const amount = (B2_SHARE * stats.ATK + B2_FLAT) * (1 + stats.OHB) * chance
            for (const unit of allies()) if (unit !== action.actor) party.heal(unit, amount, me)
          }
        }
      }
      flush()
    })

    // ---------------------------------------------------------------- the kernel

    const fieldState = (enemy: UnitId) => ({
      fieldActive: zoneUp(),
      e6ResReduction: e >= 6 && battle.presence(enemy, E6_RES) > 0,
    })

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
                parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_HITS }],
              })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            if (target === undefined || !standing(target)) throw new PolicyError(`Luocha ${me}: his Skill heals one ally, so the rule needs a standing "target"`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              skillEffect(target)
            })
            deploy()
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () => {
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, Math.max(0, party.get(me).energy - MAX_ENERGY))
              if (e >= 6) {
                for (const enemy of enemies.ids) battle.applyDebuff({ id: E6_RES, target: enemy, source: me, duration: { turns: E6_TURNS, tick: 'turnEnd' } })
              }
              addFlower()
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              party.gainEnergy(me, ULT_ENERGY)
            })
            deploy()
          },
        },
      },

      quantities: {
        flowers: () => flowers,
        zone: () => zoneUp(),
        auto_skill_ready: () => !modifiers.has(me, AUTO_CD),
      },

      attackerState: (enemy) => ({ characterConditionals: fieldState(enemy) }),
      teammateState: (_attacker: Member, enemy: UnitId) => ({ characterConditionals: fieldState(enemy) }),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        flowers = FLOWERS
        deploy()
      },
    }
  },
}
