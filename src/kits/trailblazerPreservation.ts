import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { isScannedBuild } from '../kernel/types'
import type { KernelBuild } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Trailblazer (Preservation; 8003, and 8004, which is the same kit), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 8003`), the ability script (`ability-script.mjs 8003`) and Fribbels'
 * `conditionals/character/8000/TrailblazerPreservation.ts`. Preservation, Fire, 120 energy.
 *
 * - Basic ATK: 100% (E5 110%) ATK, +20 energy, +1 SP, +1 Magma Will, toughness 30.
 * - Skill: -1 SP, +30 energy, takes 50% (E3 52%) less damage for 1 turn, +1 Magma Will, Taunts all enemies for 1 turn.
 * - Ultimate (120, +5): 100% (E5 110%) ATK + 150% (165%) DEF to all, toughness 60. The next Basic ATK is Enhanced and costs
 *   no Magma Will (one, not stacking).
 * - Talent: +1 Magma Will each time an attack hits the Trailblazer (max 8); at 4 or more the Basic ATK is Enhanced. After a Basic
 *   ATK, Skill or Ultimate, all allies get a Shield of 6% DEF + 80 (E3 6.4% + 89) for 2 turns.
 * - Enhanced Basic ATK: consumes 4 Magma Will (none after the Ultimate), 135% (146.25%) ATK to one enemy and 54% (58.5%) to
 *   the adjacent ones, +30 energy, +1 SP, no Magma Will gained, toughness 60 / 30.
 * - Trace 1: after the Skill all allies take 15% less damage for 1 turn. Trace 2: the Enhanced Basic ATK restores 5% of Max HP.
 *   Trace 3: shielded at his turn start, ATK +15% and +5 energy until the turn ends.
 * - E1: Basic ATK deals 25% DEF more, Enhanced 50% DEF more (on the adjacent enemies too: the script puts the DEF part on every
 *   hit). E2: the Talent's Shield adds 2% DEF + 27. E4: 4 Magma Will at battle start. E6: +10% DEF after an Enhanced Basic ATK
 *   or an Ultimate, up to 3, for the battle.
 * - Technique: at battle start a Shield of 30% DEF + 384 on himself for 1 turn.
 *
 * Differences from Fribbels
 * - Fribbels prices his hits as PHYSICAL (`damageElement(ElementTag.Physical)`); the text and script say Fire. Physical DMG Boost
 *   raises them and Fire DMG Boost does not. A build with a Fire or Physical DMG Boost sphere, or a relic set giving Fire or
 *   Physical DMG, therefore stops with an error instead of giving a wrong number. Break DMG is unaffected (both 2x).
 * - Fribbels' E1 DEF part is one value for the whole Basic hit; the kit converts the adjacent part from the live ATK and DEF.
 *   Its E5 Enhanced multiple is 146.3%; the text's 146.25% is used.
 *
 * Readings
 * - Magma Will from being hit is an expected value: the chance the attack reached him (the threshold of 4 is on that expectation).
 * - Shields do not stack: each new one replaces the old one (the script's `Replace`).
 *
 * IN-GAME CHECK: the Shields, the Skill's damage reductions and Taunt count down at the end of the holder's (the enemy's) turn.
 *
 * NOT MODELLED
 * - Shield Effect bonuses on the wearer (the Shield is computed from DEF).
 * - Fire or Physical DMG Boost from teammates reaching him.
 * - Crowd control.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ENHANCED_ENERGY = 30
const ULT_ENERGY = 5
const TRACE_ENERGY = 5
const TECHNIQUE_SHIELD = { def: 0.3, flat: 384 }

export const MAGMA_CAP = 8
export const MAGMA_NEEDED = 4
const E4_MAGMA = 4
const E6_CAP = 3

const SHIELD_TURNS = 2
const TECHNIQUE_TURNS = 1
const DR_TURNS = 1
const TAUNT_TURNS = 1
const TEAM_REDUCTION = 0.15
const HEAL_SHARE = 0.05
const E1_BASIC_DEF = 0.25
const E1_ENHANCED_DEF = 0.5
const E2_SHIELD = { def: 0.02, flat: 27 }

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ENHANCED = 60
const TOUGHNESS_ENHANCED_ADJACENT = 30
const TOUGHNESS_ULT = 60

const EPSILON = 1e-9

export const SKILL_REDUCTION = 'trailblazerPreservation.skill_reduction'
export const TEAM_REDUCTION_MODIFIER = 'trailblazerPreservation.team_reduction'
export const SHIELD_KEY = 'trailblazerPreservation.shield'
export const TECHNIQUE_KEY = 'trailblazerPreservation.technique_shield'

/** Multiples and shield formulas at the maximum level for this eidolon. */
export function trailblazerPreservationScalings(eidolon: number) {
  const skillUp = eidolon >= 3 // E3: Skill +2, Talent +2
  const ultUp = eidolon >= 5 // E5: Ultimate +2, Basic ATK +1
  return {
    basic: ultUp ? 1.1 : 1,
    enhanced: ultUp ? 1.4625 : 1.35,
    adjacent: ultUp ? 0.585 : 0.54,
    ultAtk: ultUp ? 1.1 : 1,
    ultDef: ultUp ? 1.65 : 1.5,
    reduction: skillUp ? 0.52 : 0.5,
    shield: skillUp ? { def: 0.064, flat: 89 } : { def: 0.06, flat: 80 },
  }
}

const ELEMENTAL_SPHERES = ['Fire DMG Boost', 'Physical DMG Boost']
/** Sets that give Fire or Physical DMG: Firesmith of Lava-Forging (107), Champion of Streetwise Boxing (105). */
const ELEMENTAL_SETS = ['Firesmith of Lava-Forging', 'Champion of Streetwise Boxing']
const ELEMENTAL_SET_IDS = ['107', '105']

function refuseElementalBuild(build: KernelBuild, member: string): void {
  const found: string[] = []
  if (isScannedBuild(build)) {
    for (const relic of build.relics) if (ELEMENTAL_SPHERES.includes(relic.mainstat)) found.push(relic.mainstat)
    for (const id of ELEMENTAL_SET_IDS) if (build.relics.filter((r) => r.set_id === id).length >= 2) found.push(`set ${id}`)
  } else {
    if (ELEMENTAL_SPHERES.includes(build.planarSphere)) found.push(build.planarSphere)
    for (const set of ELEMENTAL_SETS) if (build.relicSet1 === set || build.relicSet2 === set) found.push(set)
  }
  if (found.length > 0) {
    throw new Error(
      `${member}: Trailblazer (Preservation) with ${found.join(', ')} cannot be priced: Fribbels counts his Fire damage as Physical`,
    )
  }
}

/** The kit under one of the two character ids; their ability ids differ (800301 / 800401), their numbers do not. */
function trailblazerPreservation(characterId: '8003' | '8004'): Kit {
  const skillId = (n: string) => `${characterId}${n}`
  return {
    characterId,
    path: 'Preservation',
    element: 'Fire',
    maxEnergy: MAX_ENERGY,
    abilityVersions: [0],
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party, enemies } = battle
      const { modifiers } = timeline
      const me = self.key
      const e = self.eidolon
      refuseElementalBuild(self.kernel.build, me)
      const lv = levelsOf(self)
      const max = trailblazerPreservationScalings(e)
      const s = {
        basic: max.basic * lv.ratio('basic', skillId('01'), 0),
        enhanced: max.enhanced * lv.ratio('basic', skillId('08'), 0),
        adjacent: max.adjacent * lv.ratio('basic', skillId('08'), 1),
        ultAtk: max.ultAtk * lv.ratio('ult', skillId('03'), 0),
        ultDef: max.ultDef * lv.ratio('ult', skillId('03'), 1),
        reduction: max.reduction * lv.ratio('skill', skillId('02'), 0),
        shieldDef: max.shield.def * lv.ratio('talent', skillId('04'), 0),
        shieldFlat: max.shield.flat * lv.ratio('talent', skillId('04'), 3),
      }
      const taunt = `trailblazerPreservation.taunt:${me}`

      let magma = 0
      let free = false
      let stacks = 0
      let atkUp = false
      let enhancedNow = false

      const downed = () => party.get(me).downed
      const enhanced = () => free || magma >= MAGMA_NEEDED - EPSILON
      const gainMagma = (amount: number) => {
        magma = Math.min(MAGMA_CAP, magma + amount)
      }

      const allies = () => [...battle.members.map((m) => m.key), ...battle.members.flatMap((m) => battle.memospritesOf(m.key))]
        .filter((key) => !party.get(key).downed)

      const shield = (unit: UnitId, key: string, amount: number, turns: number) => {
        party.setShield(unit, key, amount, me)
        modifiers.apply({ id: key, target: unit, source: me, duration: { turns, tick: 'turnEnd' } })
      }
      const talentShield = () => {
        const def = battle.combatStats(me).DEF
        const amount = (s.shieldDef + (e >= 2 ? E2_SHIELD.def : 0)) * def + s.shieldFlat + (e >= 2 ? E2_SHIELD.flat : 0)
        for (const unit of allies()) shield(unit, SHIELD_KEY, amount, SHIELD_TURNS)
      }

      const addStack = () => {
        if (e >= 6) stacks = Math.min(E6_CAP, stacks + 1)
      }

      timeline.bus.on('modifierRemoved', ({ modifier }) => {
        if (modifier.id === taunt) enemies.setForcedTarget(modifier.target, undefined)
        if (modifier.source !== me || !party.has(modifier.target)) return
        if (modifier.id === SHIELD_KEY || modifier.id === TECHNIQUE_KEY) party.setShield(modifier.target, modifier.id, undefined)
        if (modifier.id === SKILL_REDUCTION || modifier.id === TEAM_REDUCTION_MODIFIER) {
          party.setDamageReduction(modifier.target, `${modifier.id}:${me}`, undefined)
        }
      })

      timeline.bus.on('allyHit', ({ unit, attack, hits }) => {
        if (unit !== me || downed() || !(hits > 0)) return
        const found = enemies.profile.attacks.find((a) => a.id === attack)
        if (!found) throw new Error(`${me}: no enemy attack "${attack}" in the profile`)
        const chance = found.target === 'bounce' ? 1 - (1 - Math.min(1, hits / found.hits)) ** found.hits : Math.min(1, hits)
        gainMagma(chance)
      })

      timeline.bus.on('turnStart', ({ unit }) => {
        if (unit !== me || !lv.major(3) || !(party.shield(me) > 0)) return
        atkUp = true
        party.gainEnergy(me, TRACE_ENERGY)
      })
      timeline.bus.on('turnEnd', ({ unit }) => {
        if (unit === me) atkUp = false
      })

      const reduce = (unit: UnitId, id: string, fraction: number) => {
        party.setDamageReduction(unit, `${id}:${me}`, fraction)
        modifiers.apply({ id, target: unit, source: me, duration: { turns: DR_TURNS, tick: 'turnEnd' } })
      }

      /**
       * The part multiple for a wanted `atk` x ATK + `def` x DEF, when the kernel's Basic ATK hit is `hitAtk` x ATK + `hitDef` x DEF
       * (its price per 100% is for that mix). Without a DEF part on either, it is just the ATK multiple.
       */
      const mixed = (atk: number, def: number, hitAtk: number, hitDef: number): number => {
        if (hitDef === 0 && def === 0) return atk
        const stats = battle.combatStats(me)
        return ((hitAtk + hitDef) * (atk * stats.ATK + def * stats.DEF)) / (hitAtk * stats.ATK + hitDef * stats.DEF)
      }
      /** Fribbels' own Basic hit multiples (the text's, with its E5 rounding of the Enhanced one). */
      const hitBasic = { atk: e >= 5 ? 1.1 : 1, def: e >= 1 ? E1_BASIC_DEF : 0 }
      const hitEnhanced = { atk: e >= 5 ? 1.463 : 1.35, def: e >= 1 ? E1_ENHANCED_DEF : 0 }

      const enemyTarget = (target: string | undefined): UnitId => {
        if (target === undefined) return battle.primary
        if (!enemies.has(target)) throw new Error(`${me}: "${target}" is not an enemy, and the Basic ATK targets an enemy`)
        return target
      }

      const normalBasic = (target: UnitId) => {
        battle.performAction(me, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          party.gainEnergy(me, BASIC_ENERGY)
          const scaling = mixed(s.basic, hitBasic.def, hitBasic.atk, hitBasic.def)
          battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', target, scaling, hit: 0, toughness: TOUGHNESS_BASIC }] })
          gainMagma(1)
          talentShield()
        })
      }

      const enhancedBasic = (target: UnitId) => {
        battle.performAction(me, 'enhanced_basic', 'basic', () => {
          battle.gainSkillPoints(1)
          party.gainEnergy(me, ENHANCED_ENERGY)
          enhancedNow = true
          try {
            const scaling = mixed(s.enhanced, hitEnhanced.def, hitEnhanced.atk, hitEnhanced.def)
            const adjacent = mixed(s.adjacent, hitEnhanced.def, hitEnhanced.atk, hitEnhanced.def)
            battle.attack({
              attacker: me,
              ability: 'BASIC',
              parts: [{
                shape: 'blast',
                target,
                scaling,
                adjacent,
                hit: 0,
                toughness: TOUGHNESS_ENHANCED,
                adjacentToughness: TOUGHNESS_ENHANCED_ADJACENT,
                // The script hits the main target twice.
                toughnessHits: [0.5, 0.5],
              }],
            })
          } finally {
            enhancedNow = false
          }
          if (lv.major(2)) party.heal(me, HEAL_SHARE * party.get(me).maxHp, me)
          addStack()
          talentShield()
          if (free) free = false
          else magma = Math.max(0, magma - MAGMA_NEEDED)
        })
      }

      const canUltimate = () => !downed() && party.get(me).energy >= MAX_ENERGY - EPSILON

      return {
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: (target) => (enhanced() ? enhancedBasic(enemyTarget(target)) : normalBasic(enemyTarget(target))),
          },
          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 1,
            use: () => {
              battle.performAction(me, 'skill', 'skill', () => {
                battle.spendSkillPoints(1)
                party.gainEnergy(me, SKILL_ENERGY)
                reduce(me, SKILL_REDUCTION, s.reduction)
                if (lv.major(1)) for (const unit of allies()) reduce(unit, TEAM_REDUCTION_MODIFIER, TEAM_REDUCTION)
                gainMagma(1)
                for (const enemy of enemies.ids) {
                  battle.applyDebuff({ id: taunt, target: enemy, source: me, duration: { turns: TAUNT_TURNS, tick: 'turnEnd' } })
                  enemies.setForcedTarget(enemy, me)
                }
                talentShield()
              })
            },
          },
          ultimate: {
            kind: 'ultimate',
            canUse: canUltimate,
            use: () => {
              if (!canUltimate()) throw new Error(`${me}: the Ultimate needs ${MAX_ENERGY} energy`)
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                party.setEnergy(me, 0)
                party.gainEnergy(me, ULT_ENERGY)
                // The kernel's Ultimate hit is (ATK + DEF multiple) x the price per 100%, both scaled by the same level ratio.
                battle.attack({
                  attacker: me,
                  ability: 'ULT',
                  parts: [{ shape: 'aoe', scaling: s.ultAtk + s.ultDef, hit: 0, toughness: TOUGHNESS_ULT }],
                })
                free = true
                addStack()
                talentShield()
              })
            },
          },
        },

        quantities: {
          magma_will: () => magma,
          enhanced: () => enhanced(),
          def_stacks: () => stacks,
        },

        attackerState: () => ({
          characterConditionals: {
            enhancedBasic: enhancedNow,
            skillActive: modifiers.has(me, SKILL_REDUCTION),
            shieldActive: atkUp,
            e6DefStacks: stacks,
          },
        }),

        teammateState: (attacker: Member): TeammateState => ({
          characterConditionals: { skillActive: modifiers.has(attacker.key, TEAM_REDUCTION_MODIFIER) },
        }),

        onBattleStart: ({ techniques }) => {
          if (e >= 4) gainMagma(E4_MAGMA)
          if (techniques) {
            const def = battle.combatStats(me).DEF
            shield(me, TECHNIQUE_KEY, TECHNIQUE_SHIELD.def * def + TECHNIQUE_SHIELD.flat, TECHNIQUE_TURNS)
          }
        },
      }
    },
  }
}

export const TrailblazerPreservation: Kit = trailblazerPreservation('8003')
/** The same kit under the other id (8004). */
export const TrailblazerPreservationStelle: Kit = trailblazerPreservation('8004')
