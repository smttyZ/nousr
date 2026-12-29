import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Seele, buffed version 1 (game id 1102, ability_version 1, Fribbels id 1102b1), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1102 --version 1`), the ability script (`ability-script.mjs 1102 --version 1`,
 * Avatar_Advanced_Seele_00_Ability.json) and Fribbels' `conditionals/character/1100/SeeleB1.ts`.
 *
 * Values are E0 (E3 / E5 in brackets); lower levels scale by the level table (K15a).
 *
 * - Energy 120. Basic ATK: 100% (110%), +20 energy, +1 SP, toughness 30 (script hit split 0.3 / 0.7).
 * - Skill: SPD +25% for 3 turns (before the damage, script), then 360% (396%), +30 energy, -1 SP, toughness 60 (split
 *   0.2 / 0.1 / 0.1 / 0.6). E2: the SPD buff stacks to 2 (one buff, each use renews it).
 * - Talent, automatic Skill: after an ally attacks, if a target of that attack is at 50% HP or below, Seele uses her Skill
 *   on it (the one with the lowest HP), once until the start of her next turn. No SP, no energy. Her own attacks count
 *   (script: any TeamLight attacker). It is a Skill, not a Follow-Up ATK (script: an inserted Skill, no `Insert` label).
 *   Memosprites are allies; a battle-event summon (Lightning-Lord) is not. Enemy HP is tracked (K10) and may be below 0.
 * - Ultimate (120, then +5): the Amplification state, then 720% (792%), toughness 90. The state is on for the Ultimate.
 * - Amplification: DMG +80% (88%) and, with B2, Quantum RES PEN +25%, for 3 turns, counted at her turn end.
 * - Trace B3: after a Basic ATK her next action is advanced 20%.
 * - E1: against an enemy at 80% HP or below, CRIT Rate +15% and 20% DEF ignored (Fribbels `e1EnemyHp80CrBoost`).
 * - E6: after the Ultimate's attack the target is in Butterfly Flurry (a debuff, 3 turns, counted at the enemy's turn
 *   end). Every later attack on it deals True DMG of 30% of the DMG that Ultimate dealt (script: a fixed value stored
 *   at the Ultimate). Removed when Seele is downed. An Ultimate on an enemy already in it first sets off the old value.
 * - Technique: Amplification at the start of battle.
 *
 * Fribbels: its `dmgBoostStacks` (B1) is set to 0 because nothing is defeated here (its default is 3), and its
 * `e6UltTargetDebuff` is off: it prices the True DMG on Seele's own hits from the current stats and gives teammates none,
 * where the script deals one stored value to every attack. The kit deals it with `Battle.dealFlatDamage`.
 *
 * IN-GAME CHECK: whether E6's True DMG is 30% of the Ultimate's damage as dealt (read), or of a number before CRIT (the
 * script reads `Result_FinalDamageBase`).
 * IN-GAME CHECK: whether the automatic Skill counts for "after using Skill" effects (read as yes).
 * IN-GAME CHECK: with a random-target (bounce) attack, any enemy it may have hit counts as its target.
 * IN-GAME CHECK: Butterfly Flurry's countdown (read: the enemy's turn end).
 *
 * NOT MODELLED (enemies never die, S6):
 * - Resurgence: Amplification and the extra turn on a kill. B1 Nightshade (+50% DMG per kill). E4 (+15 energy per kill).
 *   E6's Talent trigger when a Butterfly Flurry target is defeated.
 * - The fallback onto the lowest-HP enemy when the automatic Skill has no valid target (the script re-inserts it when the
 *   target is gone before it acts, which cannot happen here).
 * - The Technique's Stealth and its guaranteed-CRIT hit (technique damage stays out).
 */

export const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

export const AMPLIFICATION_TURNS = 3
export const SPEED_TURNS = 3
export const SPEED_PCT = 0.25
const AUTO_SKILL_HP = 0.5
const E1_HP = 0.8
export const FLURRY_TURNS = 3
export const FLURRY_SHARE = 0.3
const RIPPLING_ADVANCE = 0.2
const RES_PEN = 0.25

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const BASIC_SPLIT = [0.3, 0.7]
const SKILL_SPLIT = [0.2, 0.1, 0.1, 0.6]

const EPS = 1e-9

/** Ids before `:<her key>`. */
export const AMPLIFICATION = 'seele.amplification'
export const SPEED = 'seele.speed'
export const FLURRY = 'seele.butterfly_flurry'

/** Multiples and values at the maximum level for this eidolon. */
export function seeleScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1,
    skill: eidolon >= 3 ? 3.96 : 3.6,
    ult: eidolon >= 5 ? 7.92 : 7.2,
  }
}

export const Seele: Kit = {
  characterId: '1102',
  path: 'Hunt',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [1],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = seeleScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '1110201', 0),
      skill: max.skill * lv.ratio('skill', '1110202', 0),
      ult: max.ult * lv.ratio('ult', '1110203', 0),
    }
    const talentDelta = lv.delta('talent', '1110204', 0)
    const id = (name: string) => `${name}:${me}`
    const speedCap = e >= 2 ? 2 : 1

    /** The automatic Skill is ready; used up until the start of her next turn. */
    let autoReady = true
    /** Per enemy in Butterfly Flurry: the True DMG each attack on it adds. */
    const flurry = new Map<UnitId, number>()

    const downed = () => party.get(me).downed
    const hpRatio = (enemy: UnitId) => {
      const hp = battle.enemyHp(enemy)
      return hp.current / hp.max
    }
    const amplified = () => timeline.modifiers.has(me, id(AMPLIFICATION))
    const speedStacks = () => timeline.modifiers.get(me, id(SPEED))?.stacks ?? 0

    const amplify = () => {
      timeline.modifiers.apply({ id: id(AMPLIFICATION), target: me, source: me, duration: { turns: AMPLIFICATION_TURNS, tick: 'turnEnd' } })
    }

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and Seele's abilities target enemies`)
      return target
    }

    /** The Skill's buff and hit: the same whether she uses it or the Talent does. */
    const skillEffect = (target: UnitId) => {
      const stacks = Math.min(speedCap, speedStacks() + 1)
      timeline.modifiers.apply({
        id: id(SPEED),
        target: me,
        source: me,
        stacks,
        spdPct: SPEED_PCT * stacks,
        duration: { turns: SPEED_TURNS, tick: 'turnEnd' },
      })
      battle.attack({
        attacker: me,
        ability: 'SKILL',
        parts: [{ shape: 'single', target, hit: 0, scaling: s.skill, toughness: TOUGHNESS_SKILL, toughnessHits: SKILL_SPLIT }],
      })
    }

    const ultimate = (target: UnitId) => {
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, 0)
        party.gainEnergy(me, ULT_ENERGY)
        amplify()
        const old = flurry.get(target)
        let dealt = 0
        const stop = timeline.bus.on('damageDealt', (d) => {
          if (d.attacker === me && d.enemy === target && d.ability === 'ULT') dealt += d.damage
        })
        try {
          battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', target, hit: 0, scaling: s.ult, toughness: TOUGHNESS_ULT }] })
        } finally {
          stop()
        }
        if (e < 6) return
        if (old !== undefined) battle.dealFlatDamage({ attacker: me, enemy: target, amount: old, kind: 'TRUE', label: 'E6_TRUE_DMG' })
        battle.applyDebuff({ id: id(FLURRY), target, source: me, duration: { turns: FLURRY_TURNS, tick: 'turnEnd' } })
        flurry.set(target, FLURRY_SHARE * dealt)
      })
    }

    // E6: every attack on an enemy in Butterfly Flurry. Before the automatic Skill, which reads HP after it.
    timeline.bus.on(
      'actionUsed',
      (action: EngineEvents['actionUsed']) => {
        if (action.kind === 'trigger' || (action.actor === me && action.action === 'ultimate')) return
        for (const enemy of action.enemiesHit) {
          const amount = flurry.get(enemy)
          if (amount === undefined) continue
          battle.dealFlatDamage({ attacker: me, enemy, amount: amount * (action.hitChance[enemy] ?? 0), kind: 'TRUE', label: 'E6_TRUE_DMG' })
        }
      },
      { priority: 2 },
    )

    // Talent: after an ally attacks an enemy at half HP or below.
    timeline.bus.on('actionUsed', (action) => {
      if (!autoReady || downed() || party.isDeparted(me)) return
      if (action.kind === 'trigger' || action.summon !== undefined) return
      const low = action.enemiesHit.filter((enemy) => hpRatio(enemy) <= AUTO_SKILL_HP + EPS)
      if (low.length === 0) return
      // The lowest HP; a tie goes to the primary target, else to the first listed.
      const least = Math.min(...low.map((enemy) => battle.enemyHp(enemy).current))
      const tied = low.filter((enemy) => battle.enemyHp(enemy).current <= least + EPS)
      const target = tied.includes(battle.primary) ? battle.primary : tied[0]!
      autoReady = false
      battle.performAction(me, 'talent_skill', 'skill', () => skillEffect(target))
    })

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me) autoReady = true
    })

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === id(FLURRY)) flurry.delete(modifier.target)
    })

    timeline.bus.on('unitDowned', (event) => {
      if (event.unit !== me) return
      for (const enemy of [...flurry.keys()]) timeline.modifiers.remove(enemy, id(FLURRY))
      flurry.clear()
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
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', target: enemy, hit: 0, scaling: s.basic, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_SPLIT }],
              })
              if (lv.major(3)) timeline.advance(me, RIPPLING_ADVANCE)
            })
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              skillEffect(enemy)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !downed() && party.get(me).energy >= MAX_ENERGY - EPS,
          use: (target) => ultimate(enemyTarget(target)),
        },
      },

      quantities: {
        amplification: amplified,
        speed_stacks: speedStacks,
        auto_skill_ready: () => autoReady,
      },

      attackerState: (enemy) => {
        const on = amplified()
        const injected: InjectedBuff[] = []
        if (on) {
          injected.push(...levelBuff('DMG_PERCENT', talentDelta, 'self', 'Amplification'))
          // Fribbels gives the trace's RES PEN with the state, trace or not.
          if (!lv.major(2)) injected.push({ stat: 'RES_PEN', value: -RES_PEN, target: 'self', label: 'Lacerate locked' })
        }
        return {
          characterConditionals: {
            buffedState: on,
            speedBoostStacks: speedStacks(),
            dmgBoostStacks: 0,
            e1EnemyHp80CrBoost: e >= 1 && hpRatio(enemy) <= E1_HP + EPS,
            e6UltTargetDebuff: false,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (techniques) amplify()
      },
    }
  },
}
