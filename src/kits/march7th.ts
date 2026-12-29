import { FROZEN } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import { attackedChance } from '../equipment/attackedChance'
import { EXTRA_ABILITY, type ExtraHit } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * March 7th, Preservation (1001), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1001`), her ability script
 * (`ability-script.mjs 1001`, Avatar_Mar_7th_00_Ability.json) and Fribbels'
 * vendor/hsr-optimizer/src/lib/conditionals/character/1000/March7th.ts. Ice, 120 energy. Not March 7th - The Hunt.
 * Values are Lv10 / Lv6 (and the eidolon level in brackets).
 *
 * - Basic ATK: 100% ATK (110% from E3), +20 energy, +1 SP, toughness 30.
 * - Skill (-1 SP, +30): a shield of 57% DEF + 760 (60.8% + 845.5 from E5) on one ally for 3 turns. While that ally has 30% HP or
 *   more when shielded, its aggro is +500% (the script's parameter).
 * - Ultimate (120, +5): 150% (162% from E3) ATK on every enemy, toughness 60 each, then a 50% base chance to Freeze for 1 turn
 *   (debuffs always land). A Frozen enemy takes 60% (66%) ATK Ice Additional DMG at the start of its turn.
 * - Talent: after a shielded ally is attacked, a Counter (Follow-Up ATK) of 100% (110% from E5) ATK, +10 energy, toughness 30,
 *   2 times per turn (E4: 3).
 * - Technique: an attack (toughness 60) with a 100% base chance to Freeze a random enemy for 1 turn; its Frozen DMG is 50% ATK.
 * - B1: Skill dispels a debuff. B2: the Skill's shield lasts 1 turn longer. B3: the Ultimate's base chance +15%.
 * - E1: +6 energy for each enemy the Ultimate Freezes (script: an enemy already Frozen does not count). E2: at the start of
 *   battle, a shield of 24% DEF + 320 on the ally with the lowest HP% for 3 turns. E4: the Counter adds 30% of DEF to its DMG.
 *   E6: allies under the Skill's shield heal 4% of their Max HP + 106 at the start of their turn.
 *
 * Expected value (DESIGN.md): the enemy's attacks are spread over the allies, so a Counter happens with the chance that the
 * attack reached a shielded ally. It is one action scaled by that chance (damage, toughness, energy and uses).
 *
 * Choices: E2 with several allies at the same HP% (the start of battle) goes to the first in the team order. The Technique's
 * "random enemy" is the primary one. The Skill needs a target: the policy rule's "target".
 *
 * IN-GAME CHECK: E2's shield: which ally when all are at full HP, and does it raise aggro? Read as the first, and no.
 * IN-GAME CHECK: E1 on an enemy that is already Frozen: does it give energy? Read as no (script).
 * IN-GAME CHECK: does the Counter's 2 per turn refill at the end of March's turn (script: OnPhase2) or at its start?
 *
 * NOT MODELLED:
 * - B1's dispel. Crowd Control cancelling a Counter. Freeze against an enemy with Control RES.
 * - Shield Effect bonuses on her (Self-Enshrouded Recluse and the like), which the kernel's stats do not carry.
 * - The Technique's overworld attack and its own damage.
 */

const MAX_ENERGY = 120
const ENERGY = { basic: 20, skill: 30, ult: 5, counter: 10, e1: 6 } as const
const TOUGHNESS = { basic: 30, ult: 60, counter: 30, technique: 60 } as const
const ULT_HITS = [0.25, 0.25, 0.25, 0.25]
const SHIELD_TURNS = 3
const AGGRO = 5
const AGGRO_HP = 0.3
const COUNTERS = 2
const E2_SHARE = 0.24
const E2_FLAT = 320
const E4_DEF = 0.3
const E6_SHARE = 0.04
const E6_FLAT = 106
const TECHNIQUE_FROZEN = 0.5
const EPS = 1e-9

export const MARCH_SHIELD = 'march7th.shield'
export const MARCH_E2_SHIELD = 'march7th.e2_shield'

const FROZEN_HIT: ExtraHit = { id: 'march7th.frozen', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

export function march7thScalings(eidolon: number) {
  const ultUp = eidolon >= 3
  const skillUp = eidolon >= 5
  return {
    basic: ultUp ? 1.1 : 1.0,
    ult: ultUp ? 1.62 : 1.5,
    frozen: ultUp ? 0.66 : 0.6,
    counter: skillUp ? 1.1 : 1.0,
    shield: skillUp ? { defShare: 0.608, flat: 845.5 } : { defShare: 0.57, flat: 760 },
  }
}

export const March7th: Kit = {
  characterId: '1001',
  path: 'Preservation',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = march7thScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '100101', 0),
      ult: max.ult * lv.ratio('ult', '100103', 0),
      frozen: max.frozen * lv.ratio('ult', '100103', 3),
      counter: max.counter * lv.ratio('talent', '100104', 0),
      shield: {
        defShare: max.shield.defShare * lv.ratio('skill', '100102', 0),
        flat: max.shield.flat * lv.ratio('skill', '100102', 3),
      },
    }
    const counterLimit = COUNTERS + (e >= 4 ? 1 : 0)
    const skillShield = `${MARCH_SHIELD}:${me}`
    const e2Shield = `${MARCH_E2_SHIELD}:${me}`

    let countersUsed = 0
    let counters = 0
    /** Allies shielded when the enemy attack being resolved began. */
    let shielded = new Set<UnitId>()
    /** The chance so far that the attack being resolved reached a shielded ally. */
    let attackChance = 0
    /** Enemies she has Frozen, with the multiple of their Frozen DMG. */
    const frozen = new Map<UnitId, number>()

    const downed = () => party.get(me).downed
    const def = () => battle.combatStats(me).DEF

    const allies = (): UnitId[] =>
      battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter((id) => party.has(id) && !party.get(id).downed)

    // ---------------------------------------------------------------- shields

    const shield = (target: UnitId, key: string, modifier: string, amount: number, turns: number) => {
      // Removed first so that every application is announced (`shieldGranted`), a smaller one too.
      party.setShield(target, key, undefined)
      party.setShield(target, key, amount, me)
      modifiers.apply({ id: modifier, target, source: me, duration: { turns, tick: 'turnEnd' } })
    }

    const dropShield = (target: UnitId, key: string) => {
      if (!party.has(target)) return
      party.setShield(target, key, undefined)
      if (key === MARCH_SHIELD) party.setAggroModifier(target, skillShield, undefined)
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === skillShield) dropShield(modifier.target, MARCH_SHIELD)
      if (modifier.id === e2Shield) dropShield(modifier.target, MARCH_E2_SHIELD)
      if (modifier.id === FROZEN) frozen.delete(modifier.target)
    })

    // ---------------------------------------------------------------- Counter

    timeline.bus.on('enemyAttack', () => {
      attackChance = 0
      shielded = new Set(allies().filter((id) => party.shield(id) > 0))
    })

    const counter = (attacker: UnitId, share: number) => {
      countersUsed += share
      counters += share
      battle.performAction(me, 'counter', 'followUp', () => {
        let multiple = s.counter
        if (e >= 4) {
          // Fribbels prices ATK and DEF as one hit, so its multiple is the sum; a lowered talent lowers only the ATK part.
          const stats = battle.combatStats(me)
          multiple = (max.counter + E4_DEF) * ((s.counter * stats.ATK + E4_DEF * stats.DEF) / (max.counter * stats.ATK + E4_DEF * stats.DEF))
        }
        const random = share < 1 - EPS ? { random: { hits: 1, chance: share } } : {}
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{ shape: 'single', target: attacker, scaling: multiple * share, hit: 0, toughness: TOUGHNESS.counter * share, ...random }],
        })
        party.gainEnergy(me, ENERGY.counter * share)
      })
    }

    timeline.bus.on('allyHit', (hit) => {
      // A Skill shield the hit used up takes its aggro with it.
      if (modifiers.has(hit.unit, skillShield) && !(party.shieldOf(hit.unit, MARCH_SHIELD) > 0)) modifiers.remove(hit.unit, skillShield)
      if (downed() || !shielded.has(hit.unit)) return
      const p = attackedChance(battle, hit)
      if (!(p > 0)) return
      const before = attackChance
      const single = enemies.profile.attacks.find((a) => a.id === hit.attack)?.target === 'single'
      attackChance = single ? Math.min(1, before + p) : 1 - (1 - before) * (1 - p)
      const share = Math.min(attackChance - before, counterLimit - countersUsed)
      if (share > EPS) counter(hit.enemy, share)
    })

    timeline.bus.on('turnEnd', ({ unit }) => {
      if (unit === me) countersUsed = 0
    })

    // ---------------------------------------------------------------- E6

    timeline.bus.on('turnStart', ({ unit }) => {
      if (e < 6 || !party.has(unit) || party.get(unit).downed || !(party.shieldOf(unit, MARCH_SHIELD) > 0)) return
      party.heal(unit, (E6_SHARE * party.get(unit).maxHp + E6_FLAT) * (1 + battle.combatStats(me).OHB), me)
    })

    // ---------------------------------------------------------------- Freeze

    timeline.bus.on('turnStart', ({ unit }) => {
      const multiple = frozen.get(unit)
      if (multiple === undefined || !modifiers.has(unit, FROZEN) || downed()) return
      battle.attack({
        attacker: me,
        ability: EXTRA_ABILITY,
        parts: [{ shape: 'single', target: unit, scaling: multiple, hit: battle.extraHitIndex(me, FROZEN_HIT.id, unit), additional: true }],
      })
    })

    /** Freezes `enemy` for 1 turn. */
    const freeze = (enemy: UnitId, multiple: number) => {
      if (enemies.profile.controlRes > 0) return
      battle.applyDebuff({ id: FROZEN, target: enemy, source: me, duration: { turns: 1, tick: 'turnEnd' } })
      enemies.freeze(enemy)
      frozen.set(enemy, multiple)
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, ENERGY.basic)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS.basic }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 - EPS,
          use: (target) => {
            if (target === undefined) throw new PolicyError(`${me}'s Skill needs a target: the ally to shield (the policy rule's "target")`)
            if (!party.has(target)) throw new PolicyError(`${me}'s Skill target "${target}" is not an ally`)
            if (party.get(target).downed) throw new PolicyError(`${me}'s Skill target "${target}" is downed`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, ENERGY.skill)
              const ally = party.get(target)
              const healthy = ally.hp >= AGGRO_HP * ally.maxHp - EPS
              shield(target, MARCH_SHIELD, skillShield, s.shield.defShare * def() + s.shield.flat, SHIELD_TURNS + (lv.major(2) ? 1 : 0))
              party.setAggroModifier(target, skillShield, healthy ? AGGRO : undefined)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !downed() && party.get(me).energy >= MAX_ENERGY - EPS,
          use: () => {
            party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.gainEnergy(me, ENERGY.ult)
              // E1 counts the enemies that were not Frozen when the Ultimate began (script), a Freeze that may be there by chance
              // as that chance. Read before the attack: a break by the Ultimate itself does not take an enemy off the count.
              const unfrozen = enemies.profile.controlRes > 0 ? [] : enemies.ids.map((id) => 1 - battle.presence(id, FROZEN))
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS.ult, toughnessHits: ULT_HITS }] })
              for (const enemy of enemies.ids) freeze(enemy, s.frozen)
              const newly = unfrozen.reduce((sum, p) => sum + p, 0)
              if (e >= 1 && newly > EPS) party.gainEnergy(me, ENERGY.e1 * newly)
            })
          },
        },
      },

      quantities: {
        /** Counters left before her next turn ends. */
        counters_left: () => counterLimit - countersUsed,
        /** Counters so far, in expectation. */
        counters: () => counters,
      },

      attackerState: () => ({ characterConditionals: {}, extraHits: [FROZEN_HIT] }),
      teammateState: () => ({ characterConditionals: {} }),

      onBattleStart: ({ techniques }) => {
        if (e >= 2) {
          let lowest: UnitId | undefined
          let share = Infinity
          for (const id of allies()) {
            const now = party.get(id).hp / party.get(id).maxHp
            if (now < share - EPS) { lowest = id; share = now }
          }
          if (lowest !== undefined) shield(lowest, MARCH_E2_SHIELD, e2Shield, E2_SHARE * def() + E2_FLAT, SHIELD_TURNS)
        }
        if (!techniques) return
        const target = battle.primary
        battle.performAction(me, 'technique', 'trigger', () => {
          battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 0, hit: 0, toughness: TOUGHNESS.technique }] })
          freeze(target, TECHNIQUE_FROZEN)
        })
      },
    }
  },
}
