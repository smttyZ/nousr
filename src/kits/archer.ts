import type { Battle, HitPart, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import { certain } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Archer (1015, Rogue / Hunt, Quantum), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1015`), the ability
 * script (`ability-script.mjs 1015`, Avatar_Archer_00_Ability.json) and Fribbels' `conditionals/character/1000/Archer.ts`.
 *
 * Numbers are at the maximum levels for the eidolon (E3: Basic 110%, Skill 396% and +108% per stack; E5: Ultimate 1080%,
 * Talent 220%); lower levels scale by the level table (K15a).
 *
 * - Basic ATK: 100% (3 hits of 30 / 35 / 35%, script), +20 energy, +1 SP, toughness 30.
 * - Skill: 360%, 2 SP, +30 energy, toughness 60. One use after another in the same turn ("Circuit Connection"): see below.
 *   Each use adds 1 stack of +100% Skill DMG for the uses AFTER it (script: the modifier goes on after the damage), up to
 *   2 (E6: 3). The stacks go when he leaves the state.
 * - Ultimate (220 energy, +5): 1000% (14 hits of 4% and one of 44%), toughness 90, then +2 Charge (max 4).
 * - Talent: after another ally attacks, 1 Charge for a Follow-Up ATK: 200%, toughness 30, +5 energy, then +1 SP.
 * - Traces: Projection Magecraft (SP limit +2 while he is on the field), Hero of Justice (+1 Charge at the start),
 *   Guardian (when a Skill Point is gained and there are 4 or more, CRIT DMG +120% for 1 turn; the script reads the
 *   unclamped gain, so a gain at the limit counts too). The CRIT DMG itself is Fribbels' `cdBuff` switch.
 * - E1: at the 3rd Skill use within one turn, +2 SP (before the check whether he can go on). E2: the Ultimate first puts
 *   Quantum Weakness and Quantum RES -20% on its target for 2 turns (the RES is Fribbels' switch). E4: Ultimate DMG +150%
 *   (Fribbels). E6: +1 SP at the start of his turn, one more stack, Skill ignores 20% DEF (Fribbels).
 * - Technique: +1 Charge (when the scenario uses techniques).
 *
 * THE SKILL ACTION. `skill` is the whole Circuit Connection: he uses the Skill again and again until he has used it 5 times
 * or cannot pay for another. How many times to use it is a player's choice; "as many as possible" is this kit's (design
 * question). Each use is its own Skill action, so what reacts to a Skill reacts to each. A copy of the Skill
 * (`repeatAction`, Cerydra) is one use that does not count against the 5.
 *
 * The Follow-Up's target is the primary enemy when the ally's attack hit it, else the first enemy it hit (script: the
 * ally's single target, else a random one of those attacked).
 *
 * IN-GAME CHECK: the countdown of Guardian's buff and of E2 (the script names none; read as turn end).
 * IN-GAME CHECK: the script holds at most one Follow-Up waiting. The kit makes one for every ally action, so an ally's attack
 * that sets off another ally's follow-up gives two here, where the game may give one.
 * IN-GAME CHECK: whether a copy of the Skill adds a damage stack (read as yes).
 *
 * Approximation: an ally's follow-up priced as a fraction (expected value) still costs him a whole Charge.
 *
 * NOT MODELLED:
 * - Ultimates (his own or allies') used between two Skill uses: the engine opens no window there. His energy over 220
 *   during a Circuit Connection is lost.
 * - Ending Circuit Connection early (the "End" ability).
 * - E2's Weakness for teammates and for "number of Weakness Types" effects: only his own hits remove toughness with it.
 * - Rin Tohsaka's joint attack (Fribbels' UNIQUE ability): Rin's kit's matter.
 * - The Technique's 200% ATK hit (technique damage stays out).
 * - Everything on a killing blow or a new wave (enemies never die, S6); crowd control stopping the Talent.
 */

const MAX_ENERGY = 220
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 5

export const SKILL_COST = 2
export const MAX_SKILL_USES = 5
export const MAX_CHARGE = 4
const TRACE_CHARGE = 1
const TECHNIQUE_CHARGE = 1
const ULT_CHARGE = 2
const SKILL_POINT_RAISE = 2
const GUARDIAN_SKILL_POINTS = 4
const GUARDIAN_TURNS = 1
const E1_USES = 3
const E1_SKILL_POINTS = 2
const E2_TURNS = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const TOUGHNESS_FUA = 30
const BASIC_HITS = [0.3, 0.35, 0.35] as const
const ULT_HITS = [...Array<number>(14).fill(0.04), 0.44]

const EPS = 1e-9

export const GUARDIAN = 'archer.guardian_crit_dmg'
export const E2_DEBUFF = 'archer.e2_quantum'

/** Multiples at the maximum level for this eidolon. */
export function archerScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    skill: eidolon >= 3 ? 3.96 : 3.6,
    skillStack: eidolon >= 3 ? 1.08 : 1,
    ult: eidolon >= 5 ? 10.8 : 10,
    talent: eidolon >= 5 ? 2.2 : 2,
  }
}

export const Archer: Kit = {
  characterId: '1015',
  path: 'Hunt',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = archerScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '101501', 0),
      skill: max.skill * lv.ratio('skill', '101502', 0),
      ult: max.ult * lv.ratio('ult', '101503', 0),
      talent: max.talent * lv.ratio('talent', '101504', 0),
    }
    const stackDelta = lv.delta('skill', '101502', 1)
    const maxStacks = e >= 6 ? 3 : 2
    const id = (name: string) => `${name}:${me}`

    let charge = lv.major(2) ? TRACE_CHARGE : 0
    let stacks = 0
    let usesThisTurn = 0
    let connected = false

    const downed = () => battle.party.get(me).downed
    const gainCharge = (n: number) => {
      charge = Math.min(MAX_CHARGE, charge + n)
    }

    if (lv.major(1)) battle.raiseMaxSkillPoints(id('archer.projection'), SKILL_POINT_RAISE)

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and Archer's Skill and Ultimate target enemies`)
      return target
    }

    const implanted = (enemy: UnitId) => certain(battle.presence(enemy, id(E2_DEBUFF)))

    /** A single-target attack split into `shares`; E2's Quantum Weakness lets it remove toughness. */
    const hit = (ability: 'BASIC' | 'SKILL' | 'ULT' | 'FUA', target: UnitId, multiple: number, toughness: number, shares: readonly number[]) => {
      const weak = implanted(target)
      const parts: HitPart[] = shares.map((share) => ({
        shape: 'single',
        target,
        hit: 0,
        scaling: multiple * share,
        toughness: toughness * share,
        ...(weak && { ignoresWeakness: true }),
      }))
      battle.attack({ attacker: me, ability, parts })
    }

    const useSkill = (enemy: UnitId) => {
      battle.performAction(me, 'skill', 'skill', () => {
        usesThisTurn += 1
        battle.spendSkillPoints(SKILL_COST)
        battle.party.gainEnergy(me, SKILL_ENERGY)
        hit('SKILL', enemy, s.skill, TOUGHNESS_SKILL, [1])
        if (e >= 1 && usesThisTurn === E1_USES) battle.gainSkillPoints(E1_SKILL_POINTS)
        stacks = Math.min(maxStacks, stacks + 1)
      })
    }

    const canPay = () => battle.skillPoints >= SKILL_COST - EPS

    const circuitConnection = (enemy: UnitId) => {
      // A copy made while he is in the state (`repeatAction`): one use, not one of the 5.
      if (connected) return useSkill(enemy)
      connected = true
      try {
        let uses = 0
        do {
          useSkill(enemy)
          uses += 1
        } while (uses < MAX_SKILL_USES && canPay() && !downed() && !battle.party.isDeparted(me))
      } finally {
        connected = false
        stacks = 0
      }
    }

    timeline.bus.on('turnStart', (turn) => {
      usesThisTurn = 0
      if (turn.unit === me && e >= 6 && !downed()) battle.gainSkillPoints(1, me)
    })

    // Guardian: after a Skill Point is gained (at the limit too), with 4 or more.
    timeline.bus.on('skillPointsChanged', (event) => {
      if (!lv.major(3) || downed()) return
      if (!(Math.max(0, event.amount) + event.overflow > EPS) || event.after < GUARDIAN_SKILL_POINTS - EPS) return
      timeline.modifiers.apply({ id: id(GUARDIAN), target: me, source: me, duration: { turns: GUARDIAN_TURNS, tick: 'turnEnd' } })
    })

    // Talent: after another ally attacks.
    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      if ((action.owner ?? action.actor) === me || action.kind === 'trigger' || action.summon !== undefined || downed()) return
      if (action.enemiesHit.length === 0 || charge < 1) return
      const target = action.enemiesHit.includes(battle.primary) ? battle.primary : action.enemiesHit[0]!
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        charge -= 1
        hit('FUA', target, s.talent, TOUGHNESS_FUA, [1])
        battle.party.gainEnergy(me, FUA_ENERGY)
        battle.gainSkillPoints(1)
      })
    })

    timeline.bus.on('unitDowned', (event) => {
      if (event.unit === me) battle.raiseMaxSkillPoints(id('archer.projection'), 0)
    })

    /** E2's RES reduction on this enemy, the same whoever attacks. */
    const e2 = (enemy: UnitId) => e >= 2 && implanted(enemy)

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              hit('BASIC', battle.primary, s.basic, TOUGHNESS_BASIC, BASIC_HITS)
            }),
        },
        skill: {
          kind: 'skill',
          canUse: canPay,
          use: (target) => circuitConnection(enemyTarget(target)),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY - EPS,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              if (e >= 2) battle.applyDebuff({ id: id(E2_DEBUFF), target: enemy, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
              hit('ULT', enemy, s.ult, TOUGHNESS_ULT, ULT_HITS)
              gainCharge(ULT_CHARGE)
              battle.party.gainEnergy(me, ULT_ENERGY)
            })
          },
        },
      },

      quantities: {
        charge: () => charge,
        guardian: () => timeline.modifiers.has(me, id(GUARDIAN)),
      },

      attackerState: (enemy) => {
        // Fribbels counts each stack at the maximum level for the eidolon.
        const injected: InjectedBuff[] = stackDelta !== 0 && stacks > 0
          ? [{ stat: 'DMG_PERCENT', value: stackDelta * stacks, target: 'self', damageType: 'SKILL', label: 'Circuit Connection (level)' }]
          : []
        return {
          characterConditionals: {
            cdBuff: timeline.modifiers.has(me, id(GUARDIAN)),
            skillEnhances: stacks,
            e2QuantumResPen: e2(enemy),
            e4UltDmg: true,
            e6Buffs: true,
          },
          injectedBuffs: injected,
        }
      },

      teammateState: (_attacker, enemy) => ({ characterConditionals: { e2QuantumResPen: e2(enemy) } }),

      onBattleStart: ({ techniques }) => {
        if (techniques) gainCharge(TECHNIQUE_CHARGE)
      },
    }
  },
}
