import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Rappa (1317, Erudition, Imaginary), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1317`), the ability
 * script (`ability-script.mjs 1317`, `--json` for the whole file) and Fribbels' `conditionals/character/1300/Rappa.ts`.
 *
 * Abilities (Lv6/10/10/10 -> E3: Skill and Talent 12; E5: Ultimate 12, Basic 7)
 * - Basic ATK: 100% (110%) to one enemy, +20 energy, +1 SP, toughness 30 in two hits (0.5 / 0.5, the script's HitSplitRatio).
 * - Skill: 120% (132%) to all, +30 energy, -1 SP, toughness 30 in two hits (0.5 / 0.5).
 * - Ultimate (140 energy, +5): the Sealform state, 1 extra turn, 3 Chroma Ink, Weakness Break Efficiency +50%, Break Effect +30% (34%).
 *   No Skill or Ultimate in Sealform. Each Enhanced Basic ATK consumes 1 Ink; at 0 the state ends after that action.
 * - Enhanced Basic ATK "Demonbane Petalblade": three instances, each its own attack. 1 and 2: 100% (108%) to the target, 50% (54%)
 *   adjacent, toughness 30 / 15. 3: 100% (108%) to all, toughness 15. +5, +5, +10 energy. No SP. An enemy without Imaginary
 *   weakness loses 50% of the toughness (script: ForceStanceBreakRatio 0.5).
 * - Talent: every Weakness Break of an enemy (anyone's) gives 1 Charge (max 10). The third instance also deals Break DMG of
 *   60% (66%) + 50% (55%) per Charge of Rappa's Imaginary Break DMG to all enemies, removing 2 + Charge toughness (in game
 *   units; x3 here) whatever the weakness, and consumes all Charge. It happens at 0 Charge too (the script has no condition).
 * - Trace 1 (Sky High): breaking an elite or higher enemy gives 1 more Charge and 10 energy. Every generic enemy is elite (K30).
 * - Trace 2 (Sea Echo): in Sealform, each instance of an Enhanced Basic ATK on a Weakness Broken enemy turns the toughness it
 *   removes into 60% Super Break DMG (`battle.superBreak.deal`). The Talent's instance counts as well (script: it carries the same
 *   damage name, `Rappa_UltraAttack_Damage`; Fribbels includes its toughness too).
 * - Trace 3 (Withered Leaf): a Weakness Broken enemy takes +2% Break DMG, +1% per full 100 ATK of Rappa's above 2400 (at most
 *   +8% more), for 2 turns. The script applies it BEFORE the break's own damage (`OnBeforeBeingBreak`), so that damage has it.
 * - E1: in Sealform, ignores 15% DEF; on leaving it, +20 energy. E2: toughness of instances 1 and 2 on the target +50%.
 *   E4: all allies +12% SPD in Sealform. E6: +5 Charge at battle start, cap 15, +5 Charge after the third instance.
 * - Technique: 90 toughness (30 in game) to all enemies whatever the weakness, Break DMG of 200% to each enemy and 180% to those
 *   beside it (so a middle enemy of three takes 200% + 180% twice), +10 energy.
 *
 * Readings
 * - Charge used by the third instance is the Charge held when it starts (script: `DV_TempCount` is taken after instance 2 and the
 *   counter restarts before instance 3). Breaks by instance 3 or by the Talent's own damage are kept for the next one.
 * - Fribbels' `sealformActive` stays OFF: it brings Fribbels' own Super Break, which the adapter refuses beside `battle.superBreak`
 *   (and forces the enemy broken). The kit injects its Break Effect, DEF ignore and SPD, and scales its own toughness for the +50%
 *   Weakness Break Efficiency (no injected stat for efficiency). So the kernel's BASIC hit 0 is the plain Basic ATK, which only
 *   sets the price per 100% (K11); the multiples are the text's (Fribbels' 2.00 / 2.32 for the Enhanced Basic ATK is not used).
 * - Trace 3 for Rappa's own hits is Fribbels' `atkToBreakVulnerability` (live ATK); for a teammate's it is the slider
 *   `teammateBreakVulnerability`, at the value from Rappa's ATK as last read (every turn start and action start; a kit cannot ask
 *   the kernel from `teammateState`).
 *
 * WHERE THE SIM STOPS: the Talent's and the Technique's Break DMG need an engine hook that does not exist yet
 * (`Battle.dealBreakDamage`, see `BreakDamageDealer`). Until the battle has it, the third Enhanced Basic ATK instance and a
 * battle started with the Technique refuse with an error.
 *
 * IN-GAME CHECK (report / docs/in-game-checks.md): whether Trace 3's Vulnerability is a debuff (built: no), counts down at the
 * end of the enemy's turn (built), and applies to Super Break DMG (built: no, the text says Break DMG and so does Fribbels).
 *
 * NOT MODELLED
 * - The Talent's and the Technique's Break DMG, until the hook exists (refused, see above).
 * - Crowd control that would stop her Sealform actions (allies are never controlled).
 * - The kill-related parts of attacks (enemies never die, S6).
 */

export const MAX_ENERGY = 140
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
/** Energy of the three instances of the Enhanced Basic ATK. */
const ENHANCED_ENERGY = [5, 5, 10] as const

export const CHROMA_INK = 3
export const MAX_CHARGE = 10
const E6_CHARGE = 5
const ELITE_CHARGE = 1
const ELITE_ENERGY = 10

const SEALFORM_EFFICIENCY = 0.5
const SUPER_BREAK_RATIO = 0.6
const E1_DEF_PEN = 0.15
const E1_ENERGY = 20
const E2_TOUGHNESS = 1.5
const E4_SPD = 0.12
const NO_WEAKNESS_SHARE = 0.5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_ENHANCED = 30
const TOUGHNESS_ENHANCED_ADJACENT = 15
const TOUGHNESS_ENHANCED_LAST = 15
/** Talent: (2 + Charge) in game units, x3 here. */
const TALENT_TOUGHNESS = 2
const UNITS_PER_GAME_UNIT = 3
const TECHNIQUE_TOUGHNESS = 90
const TECHNIQUE_ENERGY = 10
const TECHNIQUE_BREAK = 2
const TECHNIQUE_BREAK_ADJACENT = 1.8
const HALVES = [0.5, 0.5] as const

const BREAK_VULN_BASE = 0.02
const BREAK_VULN_PER_STEP = 0.01
const BREAK_VULN_MAX_EXTRA = 0.08
const BREAK_VULN_ATK = 2400
const BREAK_VULN_ATK_STEP = 100
const BREAK_VULN_TURNS = 2

const EPSILON = 1e-9

export const BREAK_VULNERABILITY = 'rappa.withered_leaf'
export const E4_MODIFIER = 'rappa.e4_spd'

/**
 * The engine hook this kit needs and the battle does not have yet (a design question for the maintainer): deal `multiple` times
 * the attacker's own Break DMG against one enemy, as that enemy and the attacker are now, and book it.
 */
export interface BreakDamageDealer {
  dealBreakDamage?(attacker: string, enemy: UnitId, multiple: number): number
}

/** Multiples at the maximum level for this eidolon. */
export function rappaScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1,
    skill: eidolon >= 3 ? 1.32 : 1.2,
    enhancedMain: eidolon >= 5 ? 1.08 : 1,
    enhancedAdjacent: eidolon >= 5 ? 0.54 : 0.5,
    enhancedAll: eidolon >= 5 ? 1.08 : 1,
    ultBreakEffect: eidolon >= 5 ? 0.34 : 0.3,
    talentBreak: eidolon >= 3 ? 0.66 : 0.6,
    talentPerCharge: eidolon >= 3 ? 0.55 : 0.5,
  }
}

/** Trace 3's Break DMG taken at this ATK. */
export function witheredLeafValue(atk: number): number {
  const steps = Math.max(0, Math.floor((atk - BREAK_VULN_ATK) / BREAK_VULN_ATK_STEP + EPSILON))
  return BREAK_VULN_BASE + Math.min(BREAK_VULN_MAX_EXTRA, steps * BREAK_VULN_PER_STEP)
}

export const Rappa: Kit = {
  characterId: '1317',
  path: 'Erudition',
  element: 'Imaginary',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = rappaScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '131701', 0),
      skill: max.skill * lv.ratio('skill', '131702', 0),
      enhancedMain: max.enhancedMain * lv.ratio('basic', '131708', 0),
      enhancedAdjacent: max.enhancedAdjacent * lv.ratio('basic', '131708', 1),
      enhancedAll: max.enhancedAll * lv.ratio('basic', '131712', 0),
      ultBreakEffect: max.ultBreakEffect * lv.ratio('ult', '131703', 1),
      talentBreak: max.talentBreak * lv.ratio('talent', '131704', 2),
      talentPerCharge: max.talentPerCharge * lv.ratio('talent', '131704', 4),
    }
    const maxCharge = e >= 6 ? MAX_CHARGE + E6_CHARGE : MAX_CHARGE
    const weak = battle.weaknesses === 'all' || battle.weaknesses.includes('Imaginary')

    let sealform = false
    let ink = 0
    let charge = 0
    /** Rappa's ATK as last read, for Trace 3 on teammates' Break DMG. */
    let atk = 0
    /** Broken enemies whose `weaknessBroken` has been handled: a broken enemy not in here is being broken right now. */
    const seenBroken = new Set<UnitId>()

    const downed = () => party.get(me).downed

    const gainCharge = (amount: number) => {
      charge = Math.min(maxCharge, charge + amount)
    }

    /** Whether Trace 3's Break DMG taken is on this enemy, the instant of the break included. */
    const witheredLeaf = (enemy: UnitId) =>
      lv.major(3) && !downed() && (battle.presence(enemy, BREAK_VULNERABILITY) > 0 || (battle.enemies.isBroken(enemy) && !seenBroken.has(enemy)))

    const readAtk = () => {
      if (lv.major(3) && !downed()) atk = battle.combatStats(me).ATK
    }
    timeline.bus.on('turnStart', readAtk)
    timeline.bus.on('actionStarted', readAtk)

    // First among the listeners, so that whoever reacts to the break already finds the Vulnerability.
    timeline.bus.on('weaknessBroken', ({ enemy }) => {
      seenBroken.add(enemy)
      if (downed()) return
      if (lv.major(3)) {
        timeline.modifiers.apply({ id: BREAK_VULNERABILITY, target: enemy, source: me, duration: { turns: BREAK_VULN_TURNS, tick: 'turnEnd' } })
      }
      gainCharge(1)
      if (lv.major(1)) {
        gainCharge(ELITE_CHARGE)
        party.gainEnergy(me, ELITE_ENERGY)
      }
    }, { priority: 100 })
    timeline.bus.on('toughnessRecovered', ({ enemy }) => {
      seenBroken.delete(enemy)
    })

    // Trace 2 deals its own instances below; the grant of 0 only makes the battle ask the kernel for the Super Break price.
    if (lv.major(2)) battle.superBreak.grant(`rappa:${me}`, () => 0)

    const allies = () => [...battle.members.map((m) => m.key), ...battle.members.flatMap((m) => battle.memospritesOf(m.key))]
    const speedUp = (unit: UnitId) => timeline.modifiers.apply({ id: E4_MODIFIER, target: unit, source: me, spdPct: E4_SPD })
    timeline.bus.on('memospriteAdded', ({ unit }) => {
      if (sealform && e >= 4) speedUp(unit)
    })

    const enterSealform = () => {
      sealform = true
      ink = CHROMA_INK
      if (e >= 4) for (const unit of allies()) speedUp(unit)
    }
    const leaveSealform = () => {
      sealform = false
      ink = 0
      if (e >= 4) for (const unit of allies()) timeline.modifiers.remove(unit, E4_MODIFIER)
    }
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me && sealform) leaveSealform()
    })

    // One Chroma Ink per Enhanced Basic ATK, after it has fully resolved (the script's OnAfterSkillUse).
    timeline.bus.on('actionUsed', (action) => {
      if (!sealform || action.actor !== me || action.action !== 'enhanced_basic') return
      ink -= 1
      if (ink > 0) return
      leaveSealform()
      if (e >= 1) party.gainEnergy(me, E1_ENERGY)
    })

    /** A part's toughness with Sealform's Weakness Break Efficiency: the battle multiplies by (1 + what the kernel reports). */
    const boosted = (toughness: number) => {
      const efficiency = battle.combatStats(me).breakEfficiency ?? 0
      return (toughness * (1 + efficiency + SEALFORM_EFFICIENCY)) / (1 + efficiency)
    }

    /** One instance of the Enhanced Basic ATK (or the Talent's), then Trace 2's Super Break for what it took off broken enemies. */
    const instance = (parts: HitPart[]) => {
      let broken: Record<UnitId, number> = {}
      const off = timeline.bus.on('attackResolved', (attack) => {
        if (attack.parts === parts) broken = attack.brokenToughness ?? {}
      })
      try {
        battle.attack({ attacker: me, ability: 'BASIC', parts })
      } finally {
        off()
      }
      if (!lv.major(2)) return
      for (const [enemy, toughness] of Object.entries(broken)) {
        battle.superBreak.deal({ attacker: me, enemy }, SUPER_BREAK_RATIO, toughness)
      }
    }

    /** The engine hook for Break DMG as ability damage; throws while the battle does not have it. */
    const breakDamageHook = (what: string) => {
      const hook = (battle as Battle & BreakDamageDealer).dealBreakDamage
      if (hook === undefined) {
        throw new Error(
          `${me} (Rappa): the ${what}'s Break DMG cannot be priced yet. It needs the engine hook Battle.dealBreakDamage(attacker, enemy, multiple) ` +
            '(src/kits/rappa.ts, BreakDamageDealer).',
        )
      }
      return (enemy: UnitId, multiple: number) => {
        hook.call(battle, me, enemy, multiple)
      }
    }

    const talent = (used: number) => {
      const deal = breakDamageHook('Talent')
      const multiple = s.talentBreak + used * s.talentPerCharge
      for (const enemy of battle.enemies.ids) deal(enemy, multiple)
      instance([{
        shape: 'aoe',
        scaling: 0,
        hit: 0,
        toughness: boosted((TALENT_TOUGHNESS + used) * UNITS_PER_GAME_UNIT),
        ignoresWeakness: true,
      }])
    }

    /** An Enhanced Basic ATK instance's toughness part: half of it, ignoring weakness, against enemies not weak to Imaginary. */
    const enhancedToughness = (main: number, adjacent?: number) => ({
      toughness: boosted(main * (weak ? 1 : NO_WEAKNESS_SHARE)),
      ...(adjacent !== undefined && { adjacentToughness: boosted(adjacent * (weak ? 1 : NO_WEAKNESS_SHARE)) }),
      ignoresWeakness: !weak,
    })

    const enhancedBasic = (target: UnitId) => {
      battle.performAction(me, 'enhanced_basic', 'basic', () => {
        const main = TOUGHNESS_ENHANCED * (e >= 2 ? E2_TOUGHNESS : 1)
        for (const i of [0, 1] as const) {
          party.gainEnergy(me, ENHANCED_ENERGY[i])
          instance([{
            shape: 'blast',
            target,
            scaling: s.enhancedMain,
            adjacent: s.enhancedAdjacent,
            hit: 0,
            ...enhancedToughness(main, TOUGHNESS_ENHANCED_ADJACENT),
          }])
        }
        party.gainEnergy(me, ENHANCED_ENERGY[2])
        const used = charge
        charge = 0
        instance([{ shape: 'aoe', scaling: s.enhancedAll, hit: 0, ...enhancedToughness(TOUGHNESS_ENHANCED_LAST) }])
        talent(used)
        if (e >= 6) gainCharge(E6_CHARGE)
      })
    }

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new Error(`${me}: "${target}" is not an enemy, and her Basic ATK targets an enemy`)
      return target
    }

    const normalBasic = (target: UnitId) => {
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{ shape: 'single', target, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: HALVES }],
        })
      })
    }

    const canUltimate = () => !sealform && !downed() && party.get(me).energy >= MAX_ENERGY - EPSILON

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: (target) => (sealform ? enhancedBasic(enemyTarget(target)) : normalBasic(enemyTarget(target))),
        },
        skill: {
          kind: 'skill',
          canUse: () => !sealform && battle.skillPoints >= 1,
          use: () => {
            if (sealform) throw new Error(`${me}: no Skill in the Sealform state`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL, toughnessHits: HALVES }],
              })
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: canUltimate,
          use: () => {
            if (!canUltimate()) throw new Error(`${me}: the Ultimate needs ${MAX_ENERGY} energy, outside the Sealform state`)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              enterSealform()
              battle.grantExtraTurn(me)
            })
          },
        },
      },

      quantities: {
        sealform: () => sealform,
        chroma_ink: () => ink,
        charge: () => charge,
      },

      attackerState: (enemy) => {
        const injected: InjectedBuff[] = []
        if (sealform) {
          injected.push({ stat: 'BREAK_EFFECT', value: s.ultBreakEffect, target: 'self', label: 'Sealform Break Effect' })
          if (e >= 1) injected.push({ stat: 'DEF_PEN', value: E1_DEF_PEN, target: 'self', label: 'E1 DEF ignore' })
          if (e >= 4) injected.push({ stat: 'SPD_PERCENT', value: E4_SPD, target: 'self', label: 'E4 SPD' })
        }
        return {
          characterConditionals: {
            sealformActive: false,
            atkToBreakVulnerability: witheredLeaf(enemy),
            chargeStacks: 0,
            e1DefPen: false,
            e2Buffs: false,
            e4SpdBuff: false,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (_attacker, enemy) => ({
        characterConditionals: {
          teammateBreakVulnerability: witheredLeaf(enemy) ? witheredLeafValue(atk) : 0,
          e4SpdBuff: sealform,
        },
      }),

      onBattleStart: ({ techniques }) => {
        if (e >= 6) gainCharge(E6_CHARGE)
        readAtk()
        if (!techniques) return
        const deal = breakDamageHook('Technique')
        party.gainEnergy(me, TECHNIQUE_ENERGY)
        // 200% to each enemy and 180% to those beside it (script: every enemy, then each of its neighbours).
        for (const enemy of battle.enemies.ids) {
          deal(enemy, TECHNIQUE_BREAK)
          for (const neighbour of battle.adjacentEnemies(enemy)) deal(neighbour, TECHNIQUE_BREAK_ADJACENT)
        }
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 0, hit: 0, toughness: TECHNIQUE_TOUGHNESS, ignoresWeakness: true }] })
      },
    }
  },
}
