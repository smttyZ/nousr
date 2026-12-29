import type { Battle, HitPart, Member } from '../battle/battle'
import { certain } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import { ACTION_GAUGE } from '../engine'
import type { EngineEvents, UnitId } from '../engine/events'
import type { ConditionalValues, InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Moze (1223, Hunt, Lightning), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1223`), the ability script
 * (`ability-script.mjs 1223`) and Fribbels' `conditionals/character/1200/Moze.ts`.
 *
 * Numbers are at the maximum levels for the eidolon (E3: Ultimate 291.6%, Talent 176% and 33%; E5: Skill 165%, Basic 110%);
 * lower levels scale by the level table (K15a).
 *
 * - Basic ATK: 100%, +20 energy, +1 SP, toughness 30.
 * - Skill: 1 SP, +30 energy, toughness 60, 150%. The target becomes the Prey (before the damage) and Charge is 9. The Skill
 *   itself sets off the Additional DMG but leaves Charge at 9 (the script sets the 9 after the hit). Then Moze is Departed.
 *   Unusable with no other character able to fight, and the Prey is dispelled when the last other character is downed.
 * - Departed: he takes no turns (his own modifiers do not count down) and enemies cannot choose him, but he still uses his
 *   Ultimate and launches Follow-Ups.
 * - Talent: after an ally attacks the Prey, 30% Additional DMG (a bare hit: not an attack of his) and 1 Charge; each 3 Charge
 *   consumed, a Follow-Up on the Prey: 160% in 6 hits (8% x5 then 60%), +10 energy, toughness 30, plus one Additional DMG
 *   that uses no Charge. At 0 Charge, after that Follow-Up, the Prey is dispelled and Moze returns. Untargetable summons
 *   (Lightning-Lord) count: the Prey's script excludes no one. A random-target attack that only may hit the Prey (chance p)
 *   gives p of the Additional DMG and uses p Charge; the Follow-Up launches whole when the running total reaches 3.
 * - Ultimate (120 energy, +5): 270% on the target, toughness 90, then a Talent Follow-Up on it that uses no Charge. On the
 *   Prey it is an attack on the Prey: Additional DMG and 1 Charge (counted after its own Follow-Up).
 * - Traces: Nightfeather (after a Talent Follow-Up +1 SP, again only after Moze has started another turn); Daggerhold (on
 *   leaving Departed his action is advanced 20%, and 30% at the start of the battle); Vengewise (the Ultimate is a
 *   Follow-Up ATK in Fribbels; the Prey takes +25% Follow-Up DMG and has a second debuff, as in the script).
 * - E1: +20 energy at the start of battle, +2 per Talent Additional DMG. E2: everyone has +40% CRIT DMG against the Prey.
 *   E4: the Ultimate gives +30% DMG for 2 turns, the Ultimate included. E6: the Talent Follow-Up's multiplier +25%.
 * - Technique (when the scenario uses techniques): +30% DMG for 2 turns.
 *
 * IN-GAME CHECK (docs/in-game-checks.md): whether the Skill's own Additional DMG leaves Charge at 9; whether Prey and
 * Vengewise count as two debuffs; when Nightfeather's cooldown counts down (read as Moze's turn start, so it does not while
 * he is Departed); whether the Ultimate's Follow-Up or a Charge Follow-Up it sets off comes first (read: the Ultimate's);
 * that action advances and delays do not reach a Departed Moze.
 *
 * NOT MODELLED:
 * - The Follow-Up or Prey moving when the Prey dies (enemies never die), and waves after the first.
 * - With Vengewise locked, Fribbels still tags the Ultimate as a Follow-Up ATK for its own buffs; only the +25% is taken off.
 * - Stealth, and crowd control stopping the Talent.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 10
const E1_START_ENERGY = 20
const E1_HIT_ENERGY = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const TOUGHNESS_FUA = 30

export const MAX_CHARGE = 9
export const CHARGE_PER_FUA = 3
export const FUA_SPLIT = [0.08, 0.08, 0.08, 0.08, 0.08, 0.6] as const
const E6_BONUS = 0.25
const VENGEWISE_VULNERABILITY = 0.25
const BATTLE_ADVANCE = 0.3
const RETURN_ADVANCE = 0.2
const BUFF_TURNS = 2
const BUFF_DMG = 0.3
const EPSILON = 1e-9

export const PREY = 'moze.prey'
export const VENGEWISE = 'moze.vengewise'
export const NIGHTFEATHER_CD = 'moze.nightfeather_cooldown'
export const E4_BUFF = 'moze.e4_dmg'
export const TECHNIQUE_BUFF = 'moze.technique_dmg'

/** Multiples at the maximum level for this eidolon. */
export function mozeScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1,
    skill: eidolon >= 5 ? 1.65 : 1.5,
    ult: eidolon >= 3 ? 2.916 : 2.7,
    fua: eidolon >= 3 ? 1.76 : 1.6,
    additional: eidolon >= 3 ? 0.33 : 0.3,
  }
}

export const Moze: Kit = {
  characterId: '1223',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    // Vengewise: dealing DMG with the Ultimate "is considered as having launched a Follow-Up ATK".
    if (lv.major(3)) battle.countAsFollowUp(({ actor, kind }) => actor === me && kind === 'ultimate')
    const max = mozeScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '122301', 0),
      skill: max.skill * lv.ratio('skill', '122302', 0),
      ult: max.ult * lv.ratio('ult', '122303', 0),
      // E6 is added to the multiplier, so the level does not scale it.
      fua: max.fua * lv.ratio('talent', '122304', 2) + (e >= 6 ? E6_BONUS : 0),
      additional: max.additional * lv.ratio('talent', '122304', 0),
    }
    const id = (name: string) => `${name}:${me}`

    let charge = 0
    /** Charge consumed towards the next Follow-Up. */
    let tally = 0

    const downed = () => battle.party.get(me).downed
    const preyEnemy = (): UnitId | undefined => battle.enemies.ids.find((enemy) => timeline.modifiers.has(enemy, id(PREY)))
    const alone = () => !battle.members.some((m) => m.key !== me && !battle.party.get(m.key).downed && !battle.party.isDeparted(m.key))

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and Moze's abilities target enemies`)
      return target
    }

    const talentHitEnergy = (weight: number) => {
      if (e >= 1) battle.party.gainEnergy(me, E1_HIT_ENERGY * weight)
    }

    /** The Additional DMG as a part of the ability that carries it (Fribbels' second hit). */
    const additionalPart = (target: UnitId, weight: number): HitPart => ({
      shape: 'single',
      target,
      hit: 1,
      scaling: s.additional * weight,
      additional: true,
    })

    /** Removes the Prey; Moze comes back and, with Daggerhold, is advanced. */
    const dispel = () => {
      if (preyEnemy() === undefined) return
      for (const enemy of battle.enemies.ids) {
        timeline.modifiers.remove(enemy, id(PREY))
        timeline.modifiers.remove(enemy, id(VENGEWISE))
      }
      charge = 0
      tally = 0
      if (downed()) return
      battle.party.setTargetable(me, true)
      // A full gauge: whatever advanced or delayed it while he was off the Action Order does not count.
      timeline.resume(me, { gauge: ACTION_GAUGE })
      if (lv.major(2)) timeline.advance(me, RETURN_ADVANCE)
    }

    const followUp = (target: UnitId) => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        const onPrey = timeline.modifiers.has(target, id(PREY))
        const parts: HitPart[] = FUA_SPLIT.map((share) => ({
          shape: 'single',
          target,
          hit: 0,
          scaling: s.fua * share,
          toughness: TOUGHNESS_FUA * share,
        }))
        if (onPrey) parts.push(additionalPart(target, 1))
        battle.attack({ attacker: me, ability: 'FUA', parts })
        battle.party.gainEnergy(me, FUA_ENERGY)
        if (onPrey) talentHitEnergy(1)
        if (lv.major(1) && !timeline.modifiers.has(me, id(NIGHTFEATHER_CD))) {
          battle.gainSkillPoints(1)
          timeline.modifiers.apply({ id: id(NIGHTFEATHER_CD), target: me, source: me, duration: { turns: 1, tick: 'turnStart' } })
        }
      })
    }

    /** Uses `amount` of Charge against the Prey: the Follow-Ups it completes, then the Prey goes if none is left. */
    const consume = (target: UnitId, amount: number) => {
      const used = Math.min(amount, charge)
      charge -= used
      tally += used
      while (tally >= CHARGE_PER_FUA - EPSILON) {
        tally = Math.max(0, tally - CHARGE_PER_FUA)
        if (!downed()) followUp(target)
      }
      if (charge <= EPSILON) dispel()
    }

    /** The Ultimate's Follow-Up and Charge, once the Ultimate is over. */
    let ultimate: { target: UnitId, onPrey: boolean } | undefined
    timeline.bus.on(
      'actionUsed',
      (action: EngineEvents['actionUsed']) => {
        if (action.actor !== me || action.kind !== 'ultimate' || ultimate === undefined) return
        const { target, onPrey } = ultimate
        ultimate = undefined
        if (downed()) return
        followUp(target)
        if (onPrey && preyEnemy() === target) consume(target, 1)
      },
      { priority: 1 },
    )

    // Talent: after an ally attacks the Prey. His own attacks are handled where they happen.
    timeline.bus.on('actionUsed', (action) => {
      if ((action.owner ?? action.actor) === me || action.kind === 'trigger' || downed()) return
      const target = preyEnemy()
      if (target === undefined) return
      const weight = Math.min(action.hitChance[target] ?? 0, charge)
      if (!(weight > EPSILON)) return
      // A bare hit: Additional DMG is not an attack of Moze's.
      battle.attack({ attacker: me, ability: 'BASIC', parts: [additionalPart(target, weight)] })
      talentHitEnergy(weight)
      consume(target, weight)
    })

    timeline.bus.on('unitDowned', (event) => {
      if (event.unit === me || alone()) dispel()
    })

    const preyState = (enemy: UnitId): { conditionals: ConditionalValues, buffs: InjectedBuff[] } => {
      const marked = certain(battle.presence(enemy, id(PREY)))
      return {
        conditionals: { preyMark: marked, e2CdBoost: e >= 2 },
        // Fribbels always applies Vengewise's +25% with the mark.
        buffs:
          marked && !lv.major(3)
            ? [{ stat: 'VULNERABILITY', value: -VENGEWISE_VULNERABILITY, target: 'team', damageType: 'FUA', label: 'Vengewise locked' }]
            : [],
      }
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
              battle.party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', target: enemy, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            })
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 && preyEnemy() === undefined && !alone(),
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              battle.applyDebuff({ id: id(PREY), target: enemy, source: me })
              if (lv.major(3)) battle.applyDebuff({ id: id(VENGEWISE), target: enemy, source: me })
              charge = MAX_CHARGE
              tally = 0
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{ shape: 'single', target: enemy, scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }, additionalPart(enemy, 1)],
              })
              talentHitEnergy(1)
              timeline.suspend(me)
              battle.party.setTargetable(me, false)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: (target) => {
            const enemy = enemyTarget(target ?? preyEnemy())
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              if (e >= 4) timeline.modifiers.apply({ id: id(E4_BUFF), target: me, source: me, duration: { turns: BUFF_TURNS, tick: 'turnEnd' } })
              const onPrey = timeline.modifiers.has(enemy, id(PREY))
              const parts: HitPart[] = [{ shape: 'single', target: enemy, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }]
              if (onPrey) parts.push(additionalPart(enemy, 1))
              battle.attack({ attacker: me, ability: 'ULT', parts })
              if (onPrey) talentHitEnergy(1)
              battle.party.gainEnergy(me, ULT_ENERGY)
              ultimate = { target: enemy, onPrey }
            })
          },
        },
      },

      quantities: {
        charge: () => charge,
        prey: () => preyEnemy() !== undefined,
      },

      attackerState: (enemy) => {
        const prey = preyState(enemy)
        const technique = timeline.modifiers.has(me, id(TECHNIQUE_BUFF))
        return {
          characterConditionals: {
            ...prey.conditionals,
            e4DmgBuff: e >= 4 && timeline.modifiers.has(me, id(E4_BUFF)),
            e6MultiplierIncrease: e >= 6,
          },
          injectedBuffs: [
            ...prey.buffs,
            ...(technique ? [{ stat: 'DMG_PERCENT', value: BUFF_DMG, target: 'self', label: 'Bated Wings' } as const] : []),
          ],
        }
      },

      teammateState: (_attacker, enemy) => {
        const prey = preyState(enemy)
        return { characterConditionals: prey.conditionals, injectedBuffs: prey.buffs }
      },

      onBattleStart: ({ techniques }) => {
        if (lv.major(2)) timeline.advance(me, BATTLE_ADVANCE)
        if (e >= 1) battle.party.gainEnergy(me, E1_START_ENERGY)
        if (techniques) timeline.modifiers.apply({ id: id(TECHNIQUE_BUFF), target: me, source: me, duration: { turns: BUFF_TURNS, tick: 'turnEnd' } })
      },
    }
  },
}
