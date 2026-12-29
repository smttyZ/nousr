import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Sushang (1206, Hunt, Physical), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1206`), the ability
 * script (`ability-script.mjs 1206`, Avatar_Sushang_00_Ability.json) and Fribbels' `conditionals/character/1200/Sushang.ts`.
 *
 * Values are E0 (E3 / E5 in brackets); lower levels scale by the level table (K15a).
 *
 * - Energy 120. Basic ATK: 100% (110%), +20 energy, +1 SP, toughness 30.
 * - Skill: 210% (231%), +30 energy, -1 SP, toughness 60 (script hit split 0.3 / 0.7). Then Sword Stance, Physical
 *   Additional DMG of 100% (110%): a 33% fixed chance, certain if the target is broken after the Skill's hits (the hits
 *   that break it included). Under the Ultimate's buff, 2 more checks at 50% of the DMG, resolved BEFORE the normal one
 *   (script). Priced as expected value.
 * - Trace B2: each Sword Stance +2.5% Sword Stance DMG, max 10, for the battle. A trigger counts the stacks before it.
 *   The kit keeps the distribution of the stack count, so the expected damage is exact.
 * - Trace B3: after Basic ATK or Skill, if any enemy is broken, her next action is advanced 15%.
 * - Ultimate (120, then +5): 320% (345.6%), toughness 90, then 100% action advance, then ATK +30% (32.4%) and the extra
 *   Sword Stance checks for 2 turns. The turn it is used in counts (script `LifeStepImmediately`), at turn end.
 * - Talent: when any enemy is broken, SPD +20% (21%) for 2 turns, counted at her turn end. E6: stacks to 2, and 1 stack
 *   at the start of battle.
 * - Trace B1: at 50% HP or below, aggro -50%.
 * - E1: the Skill gives back 1 SP if the target was broken BEFORE the Skill (script).
 * - E2: a Sword Stance gives 20% DMG reduction until the start of her next turn (chance of at least one trigger times 20%).
 * - E4: Break Effect +40% (Fribbels).
 *
 * Fribbels: it adds the extra checks and the normal one into one hit with one stack count and every trigger certain. The
 * kit asks for one plain Sword Stance hit (`skillExtraHits` 1) and prices each check as a part of its own, with its chance,
 * the 50%, and the stack count expected at that moment (`skillTriggerStacks`, 0 for every other hit, so that the trace
 * does not boost other Additional DMG).
 *
 * IN-GAME CHECK: whether an Ultimate used after her action in her own turn loses that turn of the buff (read: yes).
 * IN-GAME CHECK: an Ultimate on her own turn before she acts: the "immediately takes action" is read as wasted (the script sets
 * her delay to 0, which it already is, and it is reset after her action).
 *
 * NOT MODELLED:
 * - The Technique's 80% ATK hit on all enemies (technique damage stays out) and the overworld attack.
 */

export const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

export const STANCE_CHANCE = 0.33
export const EXTRA_STANCE_SHARE = 0.5
export const RIPOSTE_MAX = 10
export const ULT_TURNS = 2
export const TALENT_TURNS = 2
const VANQUISHER_ADVANCE = 0.15
const GUILELESS_HP = 0.5
const GUILELESS_AGGRO = -0.5
const E2_REDUCTION = 0.2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const SKILL_SPLIT = [0.3, 0.7]
/** Fribbels' SKILL hits: the slash, then Sword Stance. */
const STANCE_HIT = 1

const EPS = 1e-9

/** Ids before `:<her key>`. */
export const ULT_BUFF = 'sushang.ultimate'
export const TALENT_SPEED = 'sushang.dancing_blade'
export const E2_GUARD = 'sushang.refine_in_toil'
export const GUILELESS = 'sushang.guileless'

/** Multiples and values at the maximum level for this eidolon. */
export function sushangScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1,
    skill: eidolon >= 5 ? 2.31 : 2.1,
    stance: eidolon >= 5 ? 1.1 : 1,
    ult: eidolon >= 3 ? 3.456 : 3.2,
    spd: eidolon >= 3 ? 0.21 : 0.2,
  }
}

export const Sushang: Kit = {
  characterId: '1206',
  path: 'Hunt',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = sushangScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '120601', 0),
      skill: max.skill * lv.ratio('skill', '120602', 0),
      stance: max.stance * lv.ratio('skill', '120602', 1),
      ult: max.ult * lv.ratio('ult', '120603', 0),
      spd: max.spd + lv.delta('talent', '120604', 0),
    }
    const atkDelta = lv.delta('ult', '120603', 3)
    const spdDelta = lv.delta('talent', '120604', 0)
    const id = (name: string) => `${name}:${me}`
    const talentCap = e >= 6 ? 2 : 1

    /** Chance of each Riposte stack count, 0 to 10. */
    const riposte = Array.from({ length: RIPOSTE_MAX + 1 }, (_, n) => ((n === 0 ? 1 : 0) as number))
    const expectedStacks = () => riposte.reduce((sum, p, n) => sum + p * n, 0)
    const gainStack = (chance: number) => {
      for (let n = RIPOSTE_MAX - 1; n >= 0; n--) {
        const moved = riposte[n]! * chance
        riposte[n]! -= moved
        riposte[n + 1]! += moved
      }
    }
    /** The stack count the kernel is told while a Sword Stance is priced, else 0. */
    let pricedStacks = 0
    /** Whether she has already used her Basic ATK or Skill in the turn now running. */
    let actedThisTurn = false

    const downed = () => party.get(me).downed
    const ultUp = () => timeline.modifiers.has(me, id(ULT_BUFF))
    const talentStacks = () => timeline.modifiers.get(me, id(TALENT_SPEED))?.stacks ?? 0
    const anyBroken = () => enemies.ids.some((enemy) => enemies.isBroken(enemy))

    const gainTalentStack = () => {
      const stacks = Math.min(talentCap, talentStacks() + 1)
      timeline.modifiers.apply({
        id: id(TALENT_SPEED),
        target: me,
        source: me,
        stacks,
        spdPct: s.spd * stacks,
        duration: { turns: TALENT_TURNS, tick: 'turnEnd' },
      })
    }

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and Sushang's abilities target enemies`)
      return target
    }

    const vanquisher = () => {
      if (lv.major(3) && anyBroken()) timeline.advance(me, VANQUISHER_ADVANCE)
    }

    const stance = (target: UnitId, chance: number, share: number) => {
      pricedStacks = lv.major(2) ? expectedStacks() : 0
      try {
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{ shape: 'single', target, hit: STANCE_HIT, scaling: s.stance * share * chance, additional: true }],
        })
      } finally {
        pricedStacks = 0
      }
      if (lv.major(2)) gainStack(chance)
    }

    const skill = (target: UnitId) => {
      battle.performAction(me, 'skill', 'skill', () => {
        const brokenBefore = enemies.isBroken(target)
        battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{ shape: 'single', target, hit: 0, scaling: s.skill, toughness: TOUGHNESS_SKILL, toughnessHits: SKILL_SPLIT }],
        })
        const chance = enemies.isBroken(target) ? 1 : STANCE_CHANCE
        const shares = ultUp() ? [EXTRA_STANCE_SHARE, EXTRA_STANCE_SHARE, 1] : [1]
        let none = 1
        for (const share of shares) {
          stance(target, chance, share)
          none *= 1 - chance
        }
        if (e >= 2) {
          timeline.modifiers.apply({ id: id(E2_GUARD), target: me, source: me, duration: { turns: 1, tick: 'turnStart' } })
          party.setDamageReduction(me, id(E2_GUARD), E2_REDUCTION * (1 - none))
        }
        if (e >= 1 && brokenBefore) battle.gainSkillPoints(1, me)
        vanquisher()
      })
    }

    const guileless = () => {
      if (!lv.major(1)) return
      const c = party.get(me)
      party.setAggroModifier(me, id(GUILELESS), c.hp / c.maxHp <= GUILELESS_HP + EPS ? GUILELESS_AGGRO : undefined)
    }
    for (const event of ['hpLost', 'healed'] as const) {
      timeline.bus.on(event, (change) => {
        if (change.unit === me && !downed()) guileless()
      })
    }

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me) actedThisTurn = false
    })
    timeline.bus.on('actionStarted', (action) => {
      if (action.actor === me && (action.kind === 'basic' || action.kind === 'skill') && timeline.activeTurn?.unit === me) actedThisTurn = true
    })

    timeline.bus.on('weaknessBroken', () => {
      if (!downed()) gainTalentStack()
    })
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === id(E2_GUARD) && !downed()) party.setDamageReduction(me, id(E2_GUARD), undefined)
    })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', target: enemy, hit: 0, scaling: s.basic, toughness: TOUGHNESS_BASIC }] })
              vanquisher()
            })
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => skill(enemyTarget(target)),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !downed() && party.get(me).energy >= MAX_ENERGY - EPS,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', target: enemy, hit: 0, scaling: s.ult, toughness: TOUGHNESS_ULT }] })
              // Before her own action on her own turn, the advance is wasted, as in aglaea.ts (IN-GAME CHECK).
              if (timeline.activeTurn?.unit !== me || actedThisTurn) timeline.advance(me, 1)
              timeline.modifiers.apply({
                id: id(ULT_BUFF),
                target: me,
                source: me,
                duration: { turns: ULT_TURNS, tick: 'turnEnd', countApplicationTurn: true },
              })
            })
          },
        },
      },

      quantities: {
        ultimate_buff: ultUp,
        talent_stacks: talentStacks,
        riposte_stacks: expectedStacks,
      },

      attackerState: () => {
        const on = ultUp()
        const stacks = talentStacks()
        const injected: InjectedBuff[] = [
          ...(on ? levelBuff('ATK_PERCENT', atkDelta, 'self', 'Dawn Herald') : []),
          ...levelBuff('SPD_PERCENT', spdDelta * stacks, 'self', 'Dancing Blade'),
        ]
        return {
          characterConditionals: {
            ultBuffedState: on,
            talentSpdBuffStacks: stacks,
            skillExtraHits: 1,
            skillTriggerStacks: pricedStacks,
            e2DmgReductionBuff: false,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: () => ({}),

      onBattleStart: () => {
        guileless()
        if (e >= 6) gainTalentStack()
      },
    }
  },
}
