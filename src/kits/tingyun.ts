import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import { EXTRA_ABILITY } from '../kernel/types'
import type { ExtraHit, InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { AttackerState, Kit, KitInstance, TeammateState } from './kit'

/**
 * Tingyun (1202), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1202`) and the ability script
 * (`ability-script.mjs 1202`, Avatar_Tingyun_00). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1200/Tingyun.ts.
 * Harmony, Lightning, 130 energy.
 *
 * - Basic ATK: +20 energy, +1 Skill Point, 100% ATK (110% at E3), toughness 30 in two hits (30% / 70%). Knell Subdual (B2): +40% DMG.
 * - Skill (one ally, herself allowed): -1 Skill Point, +30 energy. Benediction: the ally's ATK rises by 50% (55% at E5) of its base
 *   ATK, at most 25% (27%) of Tingyun's current ATK, for 3 of its turns. Script: both are read when the Skill is used and the result
 *   is a flat amount, so it is kept. Only the latest target holds it. Nourished Joviality (B1): her SPD +20% until her next turn.
 * - Benediction's Additional DMG: after each attack of the holder, Lightning Additional DMG of 40% (44%; E4 +20%) of the holder's ATK,
 *   on one random enemy it hit (split by hit chance). When Tingyun attacks, the holder also deals the Talent's 60% (66%) on her
 *   target. Holding it herself, she does both.
 * - Ultimate (one ally, herself allowed): 130 energy, then +5. The ally gets 50 Energy (E6: 60), not raised by Energy Regeneration
 *   Rate (`FixedAddValue`), and +50% DMG (56% at E3) for 2 turns, the turn it is applied in included (`LifeStepImmediately`).
 * - Jubilant Passage (B3): +5 energy at the start of her turn.
 * - E1: after the holder's Ultimate, its SPD +20% until its next turn. E3: Ultimate +2, Basic ATK +1. E5: Skill +2, Talent +2.
 * - Technique (only with techniques on): +50 energy at the start of battle.
 *
 * Text, script and Fribbels:
 * - E4 raises the Benediction multiplier only (text "provided by Benediction"; the script adds it to the Skill's hit, not the
 *   Talent's). Fribbels adds 20% to both, so both Additional DMG hits are priced here as extra hits (K23), never Fribbels' own.
 * - A teammate's ATK buff goes through Fribbels' switch as a share of the ally's base ATK; hers on herself is injected as flat ATK.
 *   The ally's base ATK is measured as the ATK that +100% ATK adds. An attacker that turns its ATK into more ATK (Robin in
 *   Concerto) would inflate that, so a second reading marks 100 of it unconvertible and the conversion is divided out
 *   (`Battle.combatStats` three times).
 *
 * IN-GAME CHECK: the Technique's 50 energy is read as raised by Energy Regeneration Rate, as other kits' start energy is.
 * IN-GAME CHECK: Benediction stays when Tingyun is knocked down (read as yes: nothing in the script removes it).
 *
 * NOT MODELLED:
 * - E2 (energy when the holder defeats an enemy): enemies never die.
 * - A memosprite's attacks do not trigger Benediction (the holder is the character).
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TRACE_TURN_ENERGY = 5
const TECHNIQUE_ENERGY = 50
const ULT_TARGET_ENERGY = 50
const E6_TARGET_ENERGY = 10
const BENEDICTION_TURNS = 3
const ULT_TURNS = 2
const B1_SPD = 0.2
const E1_SPD = 0.2
const E4_SHARE = 0.2
const B2_DMG = 0.4
const TOUGHNESS_BASIC = 30
const PROBE_ATK = 100

export const TINGYUN_BENEDICTION = 'tingyun.benediction'
export const TINGYUN_ULT = 'tingyun.rejoicing_clouds'
export const TINGYUN_B1_SPD = 'tingyun.nourished_joviality'
export const TINGYUN_E1_SPD = 'tingyun.windfall'

/** Numbers by eidolon, from the in-game Lv10 / Lv12 lines. E3: Ultimate and Basic ATK; E5: Skill and Talent. */
export function tingyunScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1.0,
    atkShare: e5 ? 0.55 : 0.5,
    atkCap: e5 ? 0.27 : 0.25,
    benediction: e5 ? 0.44 : 0.4,
    talent: e5 ? 0.66 : 0.6,
    ultDmg: e3 ? 0.56 : 0.5,
  }
}

export const Tingyun: Kit = {
  characterId: '1202',
  path: 'Harmony',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = tingyunScalings(e)
    const basicScaling = s.basic * lv.ratio('basic', '120201', 0)
    const benediction = s.benediction + lv.delta('skill', '120202', 0) + (e >= 4 ? E4_SHARE : 0)
    const atkShare = s.atkShare + lv.delta('skill', '120202', 1)
    const atkCap = s.atkCap + lv.delta('skill', '120202', 3)
    const talent = s.talent + lv.delta('talent', '120204', 0)
    const ultDelta = lv.delta('ult', '120203', 2)

    /** The one holder of Benediction, and the ATK it gave: flat, and as a share of the holder's base ATK. */
    let held: { ally: string, flat: number, share: number } | undefined
    /** The ally whose base ATK is being measured, and how much of its ATK no conversion may read: its requests get +100% ATK. */
    let probing: { ally: string, unconvertible: number } | undefined

    const holds = (who: string) => held?.ally === who && modifiers.has(who, TINGYUN_BENEDICTION) && !party.get(who).downed
    /** One Additional hit of 100% ATK; the parts carry the text's multiples. */
    const additionalHit: ExtraHit = { id: `${me}.benediction_additional`, damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1, element: 'Lightning' }

    const measureBaseAtk = (ally: string): number => {
      const without = battle.combatStats(ally).ATK
      const added = (unconvertible: number) => {
        probing = { ally, unconvertible }
        try {
          return battle.combatStats(ally).ATK - without
        } finally {
          probing = undefined
        }
      }
      const all = added(0)
      // What one point of ATK converts into: 0 for everyone but an ATK-to-ATK converter.
      const rate = (all - added(PROBE_ATK)) / PROBE_ATK
      return all / (1 + rate)
    }

    const probe = (who: string, target: 'self' | 'team'): InjectedBuff[] => {
      if (probing?.ally !== who) return []
      const { unconvertible } = probing
      return [
        { stat: 'ATK_PERCENT', value: 1, target, label: 'Tingyun base ATK probe' },
        ...(unconvertible > 0 ? [{ stat: 'UNCONVERTIBLE_ATK' as const, value: unconvertible, target, label: 'Tingyun base ATK probe' }] : []),
      ]
    }

    /** Additional DMG the holder deals: an extra hit on its own request, not an action. */
    const additional = (ally: string, parts: Array<{ target: UnitId, scaling: number, chance?: number }>) => {
      const hit = battle.extraHitIndex(ally, additionalHit.id)
      battle.attack({
        attacker: ally,
        ability: EXTRA_ABILITY,
        parts: parts.map(({ target, scaling, chance }) => ({
          shape: 'single' as const,
          target,
          scaling,
          hit,
          additional: true,
          ...(chance !== undefined && chance < 1 && { random: { hits: 1, chance, group: 'benediction' } }),
        })),
      })
    }

    /** Benediction's own hit: once per attack, on 1 random enemy among those the holder hit. */
    const onHolderAttack = (action: EngineEvents['actionUsed']) => {
      const total = action.enemiesHit.reduce((sum, enemy) => sum + action.hitChance[enemy]!, 0)
      if (!(total > 0)) return
      additional(
        action.actor,
        action.enemiesHit.map((target) => {
          const chance = action.hitChance[target]! / total
          return { target, scaling: benediction * chance, chance }
        }),
      )
    }

    timeline.bus.on('actionUsed', (action) => {
      const { actor, kind, summon } = action
      if (summon !== undefined || kind === 'trigger') return
      // The Talent: her attack makes the holder strike the same enemy.
      const holder = held?.ally
      if (actor === me && holder !== undefined && holds(holder) && action.expectedEnemiesHit > 0) {
        additional(holder, action.enemiesHit.map((target) => ({ target, scaling: talent })))
      }
      if (!holds(actor)) return
      if (action.expectedEnemiesHit > 0) onHolderAttack(action)
      if (e >= 1 && kind === 'ultimate') {
        modifiers.apply({ id: TINGYUN_E1_SPD, target: actor, source: me, spdPct: E1_SPD, duration: { turns: 1, tick: 'turnStart' } })
      }
    })

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me && lv.major(3)) party.gainEnergy(me, TRACE_TURN_ENERGY)
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (held?.ally !== unit) return
      held = undefined
    })

    const checkTarget = (action: string, target: string | undefined): string => {
      if (target === undefined) throw new PolicyError(`${me}'s ${action} needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new PolicyError(`${me}'s ${action} target "${target}" is not an ally character`)
      if (party.get(target).downed) throw new PolicyError(`${me}'s ${action} target "${target}" is downed`)
      return target
    }

    const spdSwitch = (who: string) => e >= 1 && modifiers.has(who, TINGYUN_E1_SPD)
    const ultBuffs = (who: string, target: 'self' | 'team'): InjectedBuff[] =>
      modifiers.has(who, TINGYUN_ULT) ? levelBuff('DMG_PERCENT', ultDelta, target, 'Tingyun Ultimate DMG') : []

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
                parts: [{ shape: 'single', scaling: basicScaling, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: [0.3, 0.7] }],
              })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const ally = checkTarget('Skill', target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              if (lv.major(1)) {
                modifiers.apply({ id: TINGYUN_B1_SPD, target: me, source: me, spdPct: B1_SPD, duration: { turns: 1, tick: 'turnStart' } })
              }
              // Read before the old Benediction goes (script order): her ATK includes one she holds herself.
              const mine = battle.combatStats(me).ATK
              const base = measureBaseAtk(ally)
              const flat = Math.min(atkShare * base, atkCap * mine)
              if (held && held.ally !== ally) modifiers.remove(held.ally, TINGYUN_BENEDICTION)
              // Capped so a rounding step cannot leave the range of Fribbels' slider.
              held = { ally, flat, share: base > 0 ? Math.min(atkShare, flat / base) : 0 }
              modifiers.apply({ id: TINGYUN_BENEDICTION, target: ally, source: me, duration: { turns: BENEDICTION_TURNS, tick: 'turnEnd' } })
            })
          },
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: (target) => {
            const ally = checkTarget('Ultimate', target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              if (party.get(ally).maxEnergy > 0) {
                party.gainEnergy(ally, ULT_TARGET_ENERGY + (e >= 6 ? E6_TARGET_ENERGY : 0), { fixed: true })
              }
              modifiers.apply({
                id: TINGYUN_ULT,
                target: ally,
                source: me,
                duration: { turns: ULT_TURNS, tick: 'turnEnd', countApplicationTurn: true },
              })
            })
          },
        },
      },

      quantities: {
        benediction_turns_left: () => (held ? (modifiers.get(held.ally, TINGYUN_BENEDICTION)?.turnsLeft ?? 0) : 0),
      },

      attackerState: (): AttackerState => {
        const mine = holds(me)
        const injected: InjectedBuff[] = [
          ...probe(me, 'self'),
          ...ultBuffs(me, 'self'),
          ...(mine ? [{ stat: 'ATK' as const, value: held!.flat, target: 'self' as const, label: 'Tingyun Benediction on herself' }] : []),
          // Fribbels adds Knell Subdual whether or not the trace is unlocked.
          ...(lv.major(2)
            ? []
            : [{ stat: 'DMG_PERCENT' as const, value: -B2_DMG, target: 'self' as const, abilityKind: 'BASIC', label: 'Tingyun B2 locked' }]),
        ]
        return {
          characterConditionals: {
            benedictionBuff: false,
            skillSpdBuff: modifiers.has(me, TINGYUN_B1_SPD),
            ultSpdBuff: spdSwitch(me),
            ultDmgBuff: modifiers.has(me, TINGYUN_ULT),
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
          ...(mine && { extraHits: [additionalHit] }),
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const who = attacker.key
        const holder = holds(who)
        const injected: InjectedBuff[] = [...probe(who, 'team'), ...ultBuffs(who, 'team')]
        return {
          characterConditionals: {
            benedictionBuff: holder,
            teammateAtkBuffValue: holder ? held!.share : 0,
            ultDmgBuff: modifiers.has(who, TINGYUN_ULT),
            ultSpdBuff: spdSwitch(who),
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
          ...(holder && { extraHits: [additionalHit] }),
        }
      },

      onBattleStart: ({ techniques }) => {
        if (techniques) party.gainEnergy(me, TECHNIQUE_ENERGY)
      },
    }
  },
}
