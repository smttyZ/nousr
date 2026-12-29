import type { Battle, HitPart, Member } from '../battle/battle'
import { enemyHitChances, distinctEnemiesHitDistribution } from '../battle/hitProbability'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import { EXTRA_ABILITY, type ExtraHit, type InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Jade (1314), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1314`), the ability script
 * (`ability-script.mjs 1314`) and Fribbels' `conditionals/character/1300/Jade.ts`. Erudition, Quantum, 140 energy.
 *
 * - Basic ATK: 90% blast, 30% adjacent (99% / 33% at E5), +20 energy, +1 SP, toughness 30 / 15.
 * - Skill: -1 SP, +30 energy, one ally (herself allowed) becomes the Debt Collector for 3 turns, counted down at the start of
 *   JADE's turns (not extra turns). Not usable while there is one. An ally Collector: SPD +30; after it attacks it loses 2% of
 *   its Max HP (down to 1) and Jade deals Additional DMG of 25% of her ATK (27% at E3) to each enemy hit. Jade as Collector: the
 *   Additional DMG only.
 * - Ultimate (140 energy, +5): 240% AoE (264% at E5), toughness 60; the next 2 Talent Follow-Ups have their multiple +80%
 *   (+88% at E5). Another Ultimate sets the count back to 2 (script: `ReplaceByCaster`).
 * - Talent: 1 Charge per enemy hit by Jade's Basic ATK or Ultimate (not her Follow-Up), and by any attack of the Collector.
 *   At 8, 8 are consumed (the rest stays) for a Follow-Up on all enemies: 120% (132% at E3), +10 energy, toughness 30, in the
 *   script's 5 hits (4 x 15% + 40%; enhanced 4 x 10% + 60%). It gives 5 Pawned Asset BEFORE its damage.
 * - Pawned Asset (max 50): CRIT DMG +2.4% each (2.64% at E3), and with B3 ATK +0.5% each. B1: 1 per enemy entering, +3 at the
 *   start of the turn of whoever has the Collector state.
 * - E1: Follow-Up DMG +32%; a Collector attack hitting 2 / 1 enemies gives 1 / 2 more Charge. E2: CRIT Rate +18% at 15 stacks.
 *   E4: DEF ignore 12% for 3 turns from the Ultimate (itself included). E6: while there is a Collector, Quantum RES PEN +20% and
 *   Jade has the Collector state herself (Additional DMG, +3 stacks at her turn start, E1).
 * - B2: advance 50% at battle start. Technique: 15 Pawned Asset and 1 Charge per enemy (the Charge is in the script only).
 *
 * Readings taken from the script:
 * - Charge is per enemy per attack, never per hit instance; the excess over 8 carries, and two Follow-Ups can go back to back.
 * - Attacks of the Collector's memosprite or summon are not the Collector's (the modifier sits on the character).
 * - A downed Collector or a downed Jade ends the state.
 *
 * Expected value: Charge can be fractional (random targets) and the threshold of 8 is taken on the expected value.
 *
 * IN-GAME CHECK: do the attacks of the Collector's memosprite give Charge and Additional DMG? Built: no.
 * IN-GAME CHECK: does the Technique give 1 Charge per enemy (script), which the text does not say?
 *
 * NOT MODELLED:
 * - The Technique's 50% ATK hit (technique damage stays out) and Blind Fealty.
 * - Enemies entering in later waves (waves are not modelled).
 */

const MAX_ENERGY = 140
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 10

export const CHARGE_NEEDED = 8
export const MAX_PAWNED = 50
const FUA_PAWNED = 5
const COLLECTOR_TURN_PAWNED = 3
const ENTER_PAWNED = 1
const TECHNIQUE_PAWNED = 15
const TECHNIQUE_CHARGE_PER_ENEMY = 1

export const COLLECTOR_TURNS = 3
const COLLECTOR_SPD = 30
const COLLECTOR_HP_SHARE = 0.02
const ENHANCED_FUAS = 2
const E4_TURNS = 3
const B2_ADVANCE = 0.5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_BASIC_ADJACENT = 15
const TOUGHNESS_ULT = 60
const TOUGHNESS_FUA = 30

/** The script's hit splits of the Follow-Up. */
const FUA_SPLIT = [0.15, 0.15, 0.15, 0.15, 0.4] as const
const FUA_SPLIT_ENHANCED = [0.1, 0.1, 0.1, 0.1, 0.6] as const

const EPS = 1e-9

export const COLLECTOR_MODIFIER = 'jade.debt_collector'
export const E4_MODIFIER = 'jade.e4_def_ignore'

const ADDITIONAL: ExtraHit = { id: 'jade.additional', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

/** Ability numbers by eidolon (E3: Skill and Talent Lv12; E5: Ultimate Lv12 and Basic ATK Lv7). */
export function jadeScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l5 ? 0.99 : 0.9,
    basicAdjacent: l5 ? 0.33 : 0.3,
    additional: l3 ? 0.27 : 0.25,
    ult: l5 ? 2.64 : 2.4,
    ultFuaBuff: l5 ? 0.88 : 0.8,
    fua: l3 ? 1.32 : 1.2,
    pawnedCritDmg: l3 ? 0.0264 : 0.024,
  }
}

export const Jade: Kit = {
  characterId: '1314',
  path: 'Erudition',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = jadeScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '131401', 0),
      basicAdjacent: max.basicAdjacent * lv.ratio('basic', '131401', 1),
      additional: max.additional * lv.ratio('skill', '131402', 2),
      ult: max.ult * lv.ratio('ult', '131403', 2),
      ultFuaBuff: max.ultFuaBuff * lv.ratio('ult', '131403', 0),
      fua: max.fua * lv.ratio('talent', '131404', 4),
    }
    // Fribbels applies the CRIT DMG per stack at the maximum level (K15a).
    const critDmgDelta = lv.delta('talent', '131404', 0)

    let collector: string | undefined
    let collectorTurns = 0
    let charge = 0
    let pawned = 0
    let enhancedLeft = 0
    /** Whether the Follow-Up being priced is an enhanced one. */
    let pricingEnhanced = false
    let launching = false
    /** The attacks of each action in progress, by action serial (Additional DMG parts left out). */
    const pending = new Map<number, HitPart[][]>()

    const standing = () => !party.get(me).downed
    /** Whether `unit` has the Debt Collector state: the Collector, and at E6 Jade too. */
    const hasState = (unit: string) => collector !== undefined && (unit === collector || (e >= 6 && unit === me))

    const gainPawned = (n: number) => {
      pawned = Math.min(MAX_PAWNED, pawned + n)
    }

    const endCollector = () => {
      if (collector === undefined) return
      modifiers.remove(collector, COLLECTOR_MODIFIER)
      collector = undefined
      collectorTurns = 0
    }

    const followUp = () => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        charge = Math.max(0, charge - CHARGE_NEEDED)
        const enhanced = enhancedLeft > 0
        gainPawned(FUA_PAWNED)
        const multiple = s.fua + (enhanced ? s.ultFuaBuff : 0)
        const split = enhanced ? FUA_SPLIT_ENHANCED : FUA_SPLIT
        pricingEnhanced = enhanced
        try {
          battle.attack({
            attacker: me,
            ability: 'FUA',
            parts: split.map((share) => ({ shape: 'aoe' as const, scaling: multiple * share, hit: 0, toughness: TOUGHNESS_FUA * share })),
          })
        } finally {
          pricingEnhanced = false
        }
        if (enhanced) enhancedLeft -= 1
        party.gainEnergy(me, FUA_ENERGY)
      })
    }

    const launch = () => {
      if (launching) return
      launching = true
      try {
        while (charge >= CHARGE_NEEDED - EPS && standing() && !party.isDeparted(me)) followUp()
      } finally {
        launching = false
      }
    }

    const additionalDamage = (attacks: HitPart[][]) => {
      const chances = enemyHitChances({ attacks, enemies: battle.enemies.ids, primary: battle.primary })
      const hit = battle.extraHitIndex(me, ADDITIONAL.id)
      const parts: HitPart[] = battle.enemies.ids
        .filter((id) => chances[id]! > EPS)
        .map((target) => {
          const chance = chances[target]!
          return {
            shape: 'single',
            target,
            scaling: s.additional * chance,
            hit,
            additional: true,
            ...(chance < 1 - EPS && { random: { hits: 1, chance, group: `additional:${target}` } }),
          }
        })
      if (parts.length > 0) battle.attack({ attacker: me, ability: EXTRA_ABILITY, parts })
    }

    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined) return
      const parts = attack.parts.filter((p) => p.additional !== true)
      if (parts.length === 0) return
      const list = pending.get(serial) ?? []
      list.push([...parts])
      pending.set(serial, list)
    })

    // After an attack of Jade's or the Collector's: HP cost, Additional DMG, Charge, then the Follow-Up.
    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      const attacks = pending.get(action.serial)
      pending.delete(action.serial)
      if (attacks === undefined || action.kind === 'trigger' || action.summon !== undefined || !standing()) return
      const actor = action.actor
      if (actor !== me && actor !== collector) return

      if (hasState(actor)) {
        // Jade never pays HP; an ally Collector does.
        if (actor !== me) party.consumeHp(actor, COLLECTOR_HP_SHARE * party.get(actor).maxHp, me)
        additionalDamage(attacks)
      }

      // Her own Follow-Up gives no Charge (nor E1's).
      if (actor === me && action.kind !== 'basic' && action.kind !== 'ultimate') return
      const distribution = distinctEnemiesHitDistribution({ attacks, enemies: battle.enemies.ids, primary: battle.primary })
      charge += distribution.reduce((sum, p, count) => sum + p * count, 0)
      if (e >= 1 && hasState(actor)) charge += 2 * (distribution[1] ?? 0) + (distribution[2] ?? 0)
      launch()
    })

    timeline.bus.on('turnStart', (turn) => {
      if (turn.extra === true) return
      if (standing() && lv.major(1) && hasState(turn.unit)) gainPawned(COLLECTOR_TURN_PAWNED)
      if (turn.unit === me && collector !== undefined) {
        collectorTurns -= 1
        if (collectorTurns <= 0) endCollector()
      }
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me || unit === collector) endCollector()
    })

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new PolicyError(`${me}'s Skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new PolicyError(`${me}'s Skill target "${target}" is not an ally character`)
      if (party.get(target).downed) throw new PolicyError(`${me}'s Skill target "${target}" is downed`)
      return target
    }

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
                parts: [
                  { shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC },
                  ...battle.adjacentEnemies(battle.primary).map((target) => (
                    { shape: 'single' as const, target, scaling: s.basicAdjacent, hit: 0, toughness: TOUGHNESS_BASIC_ADJACENT }
                  )),
                ],
              })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 && collector === undefined,
          use: (target) => {
            const ally = checkTarget(target)
            if (collector !== undefined) throw new Error(`${me} cannot use her Skill while there is a Debt Collector`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              collector = ally
              collectorTurns = COLLECTOR_TURNS
              modifiers.apply({ id: COLLECTOR_MODIFIER, target: ally, source: me, ...(ally !== me && { spdFlat: COLLECTOR_SPD }) })
            })
          },
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              enhancedLeft = ENHANCED_FUAS
              if (e >= 4) modifiers.apply({ id: E4_MODIFIER, target: me, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
            }),
        },
      },

      quantities: {
        charge: () => charge,
        pawned_asset: () => pawned,
        enhanced_follow_ups: () => enhancedLeft,
        has_debt_collector: () => collector !== undefined,
        debt_collector_turns: () => collectorTurns,
      },

      attackerState: () => {
        const injected: InjectedBuff[] = []
        if (critDmgDelta !== 0 && pawned > 0) {
          injected.push({ stat: 'CRIT_DMG', value: critDmgDelta * pawned, target: 'self', label: 'Jade Pawned Asset (level)' })
        }
        // Fribbels always gives the trace's ATK.
        if (!lv.major(3) && pawned > 0) {
          injected.push({ stat: 'ATK_PERCENT', value: -0.005 * pawned, target: 'self', label: 'Asset Forfeiture locked' })
        }
        return {
          extraHits: [ADDITIONAL],
          characterConditionals: {
            enhancedFollowUp: pricingEnhanced,
            pawnedAssetStacks: pawned,
            e1FuaDmgBoost: e >= 1,
            e2CrBuff: e >= 2,
            e4DefShredBuff: e >= 4 && modifiers.has(me, E4_MODIFIER),
            e6ResShredBuff: e >= 6 && collector !== undefined,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member): TeammateState => ({
        characterConditionals: { debtCollectorSpdBuff: collector !== undefined && (attacker.key as UnitId) === collector },
      }),

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) gainPawned(ENTER_PAWNED * battle.enemies.ids.length)
        if (lv.major(2)) timeline.advance(me, B2_ADVANCE)
        if (techniques) {
          gainPawned(TECHNIQUE_PAWNED)
          charge += TECHNIQUE_CHARGE_PER_ENEMY * battle.enemies.ids.length
          launch()
        }
      },
    }
  },
}
