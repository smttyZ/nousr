import type { Battle, HitPart, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Feixiao (1220, Hunt, Wind), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1220`), the ability script
 * (`ability-script.mjs 1220`) and Fribbels' `conditionals/character/1200/Feixiao.ts`. She has no energy bar: her Ultimate uses
 * "Flying Aureus". Numbers are at the maximum levels for the eidolon (E3: Basic 110%, Ultimate 64.8%+33% and 172.8%; E5: Skill
 * 220%, Talent 121% and DMG +66%); lower levels scale by the level table (K15a).
 *
 * - Basic ATK: 100%, +1 SP, toughness 30. Skill: 200%, 1 SP, toughness 60, then 1 extra Talent Follow-Up on the target (the
 *   script inserts it with `IsUnCountedInsert`: it does not use up the Talent's once per turn).
 * - Flying Aureus: max 12, the Ultimate costs 6. 1 point per 2 attacks by allies (her own Basic ATK, Skill and Follow-Ups
 *   count, her Ultimate does not; the script counts in `Ultramode` not at all). At 12 the attack count is held at 2, so one
 *   point follows the next Ultimate (the script then runs its "cost count, gain point" step after the Ultimate).
 * - Talent: after another ally attacks, a Follow-Up on the primary target (110%, toughness 15), once per turn of hers (reset at
 *   the start of her turn); that attack already has the +60% DMG for 2 turns (the script adds it before the hit).
 * - Ultimate: 6 hits, then 160%. Each of the 6 is Boltsunder Blitz (target broken: 60% + 30%) or Waraxe Skyward (not broken:
 *   60% + 30%): the right one is assumed, so each deals 90% (the text's "up to 700%"). Each hit is its own attack call, so the
 *   hits after the one that breaks are priced against a broken enemy. 15 toughness per hit (90 in all, none on the last),
 *   ignoring Weakness Type; Weakness Break Efficiency +100% on the hits against an enemy that is not broken.
 * - The Ultimate is a Follow-Up ATK (trace B2), so it takes Follow-Up DMG bonuses (`followUps.ts`).
 * - Traces: Heavenpath (+3 Aureus at the start of battle; at the start of her turn, if the Talent launched no Follow-Up in the
 *   previous turn, 1 attack toward Aureus, the first turn included, as the script has it); Formshift (Ultimate is a
 *   Follow-Up; Follow-Up CRIT DMG +36%, Fribbels'); Boltcatch (Skill: ATK +48% for 3 turns, the Skill included).
 * - E1: after each of the 6 hits, +10% of the original DMG (max 5 stacks) until the Ultimate ends: the hits take x1.0 to x1.5
 *   and the last one x1.5. Fribbels averages this into one +30.71% switch; the kit turns it off and scales each hit.
 * - E2: each Follow-Up ATK by an ally adds 2 to the attack count (a whole point), up to 6 times between the ends of her turns.
 * - E4: the Talent Follow-Up's toughness +100%, and SPD +8% for 2 turns. E6: Ultimate RES PEN +20% and the Talent's Follow-Up is
 *   also Ultimate DMG with +140% multiplier (Fribbels' `e6Buffs`).
 * - Technique: +1 Aureus. Its damage is left out (technique damage stays out).
 *
 * IN-GAME CHECK: the phase the 2-turn and 3-turn buffs count down at (read as turn end); whether Lightning-Lord / Souldragon
 * attacks count toward Aureus or set off the Talent (read as no: battle events are not allies); how many attacks are held
 * while Aureus is full (read as 2).
 *
 * NOT MODELLED:
 * - The Technique's damage on entering battle; "no primary target, a random enemy" (enemies never die).
 * - Crowd control stopping the Talent.
 * - A locked Formshift only removes the Follow-Up CRIT DMG and the Ultimate's Follow-Up status here; Fribbels still tags the
 *   Ultimate as a Follow-Up for buffs.
 * - E4's SPD also sits in Fribbels' stats all battle (nothing of hers scales with SPD).
 */

export const MAX_AUREUS = 12
export const ULT_COST = 6
const ATTACKS_PER_AUREUS = 2
const START_AUREUS = 3
const TECHNIQUE_AUREUS = 1
export const E2_MAX_PER_TURN = 6

const ULT_HITS = 6
const E1_STEP = 0.1
const E1_MAX = 5
const E6_FUA_BONUS = 1.4

const DMG_TURNS = 2
const ATK_TURNS = 3
const E4_TURNS = 2
const E4_SPD = 0.08

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT_HIT = 15
const TOUGHNESS_FUA = 15

export const TALENT_DMG = 'feixiao.talent_dmg'
export const SKILL_ATK = 'feixiao.skill_atk'
export const E4_SPD_BUFF = 'feixiao.e4_spd'

/** Multiples at the maximum level for this eidolon. */
export function feixiaoScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    skill: eidolon >= 5 ? 2.2 : 2,
    ultHit: eidolon >= 3 ? 0.648 : 0.6,
    ultBonus: eidolon >= 3 ? 0.33 : 0.3,
    ultFinal: eidolon >= 3 ? 1.728 : 1.6,
    talent: eidolon >= 5 ? 1.21 : 1.1,
  }
}

export const Feixiao: Kit = {
  characterId: '1220',
  path: 'Hunt',
  element: 'Wind',
  maxEnergy: 0,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = feixiaoScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '122001', 0),
      skill: max.skill * lv.ratio('skill', '122002', 0),
      ultHit: max.ultHit * lv.ratio('ult', '122008', 0),
      ultBonus: max.ultBonus * lv.ratio('ult', '122008', 1),
      ultFinal: max.ultFinal * lv.ratio('ult', '122003', 0),
      talent: max.talent * lv.ratio('talent', '122004', 0),
    }
    const dmgDelta = lv.delta('talent', '122004', 4)
    const id = (name: string) => `${name}:${me}`

    let aureus = 0
    /** Ally attacks counted toward the next point. */
    let count = 0
    let talentReady = true
    let e2Left = E2_MAX_PER_TURN

    const downed = () => battle.party.get(me).downed
    const has = (name: string) => timeline.modifiers.has(me, id(name))

    const convert = () => {
      if (count >= ATTACKS_PER_AUREUS && aureus < MAX_AUREUS) {
        aureus += 1
        count -= ATTACKS_PER_AUREUS
      }
    }
    const addCount = (n: number) => {
      count += n
      if (aureus >= MAX_AUREUS) count = Math.min(count, ATTACKS_PER_AUREUS)
      convert()
    }

    const talentFollowUp = (target: UnitId) => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        timeline.modifiers.apply({ id: id(TALENT_DMG), target: me, source: me, duration: { turns: DMG_TURNS, tick: 'turnEnd' } })
        if (e >= 4) timeline.modifiers.apply({ id: id(E4_SPD_BUFF), target: me, source: me, spdPct: E4_SPD, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{ shape: 'single', target, scaling: s.talent + (e >= 6 ? E6_FUA_BONUS : 0), hit: 0, toughness: TOUGHNESS_FUA * (e >= 4 ? 2 : 1) }],
        })
      })
    }

    // Formshift: her Ultimate "is considered as a Follow-Up ATK".
    if (lv.major(2)) battle.countAsFollowUp(({ actor, kind }) => actor === me && kind === 'ultimate')

    // Counting ally attacks toward Flying Aureus, then the Talent. Counting comes first (the script counts before the attack).
    timeline.bus.on(
      'actionUsed',
      (action) => {
        if (action.kind === 'trigger' || action.summon !== undefined || action.enemiesHit.length === 0 || downed()) return
        if (!battle.isAlly(action.actor)) return
        const mine = (action.owner ?? action.actor) === me
        if (mine && action.kind === 'ultimate') return
        if (e >= 2 && e2Left > 0 && action.followUp) {
          e2Left -= 1
          addCount(2)
        } else addCount(1)
      },
      { priority: 10 },
    )

    timeline.bus.on('actionUsed', (action) => {
      if (!talentReady || (action.owner ?? action.actor) === me || !battle.isAlly(action.actor)) return
      if (action.kind === 'trigger' || action.summon !== undefined || action.enemiesHit.length === 0 || downed()) return
      talentReady = false
      talentFollowUp(action.enemiesHit.includes(battle.primary) ? battle.primary : action.enemiesHit[0]!)
    })

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me) return
      // Heavenpath: nothing launched by the Talent since the last turn started.
      if (talentReady && lv.major(1)) addCount(1)
      talentReady = true
    })
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === me) e2Left = E2_MAX_PER_TURN
    })

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and Feixiao's Skill and Ultimate target enemies`)
      return target
    }

    const ultimate = (target: UnitId) => {
      /** One of the 6 hits, then the last: `boost` is E1's stacks at that moment. */
      const hit = (scaling: number, boost: number, toughness: number, split: boolean) => {
        const broken = battle.enemies.isBroken(target)
        let t = toughness
        if (!broken && t > 0) {
          const eff = battle.combatStats(me).breakEfficiency ?? 0
          // +100% Break Efficiency for this hit only, on top of her own (the engine multiplies by 1 + eff).
          t = (toughness * (2 + eff)) / (1 + eff)
        }
        // Boltsunder Blitz lands as 10% then 90% (script HitSplitRatio), Waraxe Skyward as one hit.
        const shares = split && broken ? [0.1, 0.9] : [1]
        const parts: HitPart[] = shares.map((share) => ({
          shape: 'single',
          target,
          hit: 0,
          scaling: scaling * boost * share,
          toughness: t * share,
          ignoresWeakness: true,
        }))
        battle.attack({ attacker: me, ability: 'ULT', parts })
      }
      const boostAt = (stacks: number) => (e >= 1 ? 1 + E1_STEP * Math.min(E1_MAX, stacks) : 1)
      for (let i = 0; i < ULT_HITS; i++) hit(s.ultHit + s.ultBonus, boostAt(i), TOUGHNESS_ULT_HIT, true)
      hit(s.ultFinal, boostAt(ULT_HITS), 0, false)
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', target: enemy, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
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
              if (lv.major(3)) timeline.modifiers.apply({ id: id(SKILL_ATK), target: me, source: me, duration: { turns: ATK_TURNS, tick: 'turnEnd' } })
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', target: enemy, scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }] })
            })
            if (!downed()) talentFollowUp(enemy)
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => aureus >= ULT_COST && !downed(),
          use: (target) => {
            const enemy = enemyTarget(target)
            aureus -= ULT_COST
            battle.performAction(me, 'ultimate', 'ultimate', () => ultimate(enemy))
            convert()
          },
        },
      },

      quantities: {
        flying_aureus: () => aureus,
        attack_count: () => count,
        talent_ready: () => talentReady,
      },

      attackerState: (enemy) => {
        const injected: InjectedBuff[] = []
        if (has(TALENT_DMG)) injected.push(...levelBuff('DMG_PERCENT', dmgDelta, 'self', 'Thunderhunt DMG'))
        if (!lv.major(2)) injected.push({ stat: 'CRIT_DMG', value: -0.36, target: 'self', damageType: 'FUA', label: 'Formshift locked' })
        return {
          characterConditionals: {
            // Fribbels forces the enemy broken when this is on, so it must follow the enemy.
            weaknessBrokenUlt: battle.enemies.isBroken(enemy),
            talentDmgBuff: has(TALENT_DMG),
            skillAtkBuff: has(SKILL_ATK),
            e1OriginalDmgBoost: false,
          },
          injectedBuffs: injected,
        }
      },

      // She gives her teammates nothing.
      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) aureus += START_AUREUS
        if (techniques) aureus = Math.min(MAX_AUREUS, aureus + TECHNIQUE_AUREUS)
      },
    }
  },
}
