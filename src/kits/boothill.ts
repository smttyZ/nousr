import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Boothill (1315, The Hunt, Physical), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1315`), the ability script
 * (`ability-script.mjs 1315`) and Fribbels' `conditionals/character/1300/Boothill.ts`. Values are Lv6/10/10/10
 * (E3: Ultimate 12, Basic 7; E5: Skill and Talent 12).
 *
 * - Basic ATK: 100% (110%), +20 energy, +1 SP, toughness 30 (script hit split 0.3 / 0.7).
 * - Skill (-1 SP, no energy): Standoff with one enemy. 2 turns, counted down at the start of each of his turns (text; script
 *   `ModifierPhase1End`). No Skill meanwhile, the Basic ATK is Enhanced and can only target that enemy. The enemy is Taunted onto
 *   him and takes +30% (33%) from his attacks only. The turn does not end.
 * - Enhanced Basic ATK: 220% (242%), +30 energy, no SP, toughness 60 in six hits (script `HitSplitRatio` 1/6), +50% per Pocket
 *   Trickshot.
 * - Talent: Pocket Trickshot, max 3. If the target is Weakness Broken when the Enhanced Basic ATK's hits have landed (the hits that
 *   break it included: the script tests the flag after them) and he had 1+ stacks before the attack, it takes 70 / 120 / 170%
 *   (77 / 132 / 187%) of his Break DMG, counting at most 16 x 30 = 480 toughness.
 * - Winning the Standoff (the enemy is Weakness Broken, by anyone): +1 stack, then the Standoff ends. The script gives the stack
 *   when the breaking attack has resolved, so that attack uses the old count.
 * - Ultimate (115, then +5): Physical Weakness on one enemy for 2 turns, THEN 400% (432%) with 90 toughness (hit split 0.2 /
 *   0.8), THEN its action is delayed 40% (42%).
 * - B1 Ghost Load: CRIT Rate / DMG from Break Effect (Fribbels `beToCritBoost`). B3 Point Blank: +10 energy per stack won, at the
 *   cap too.
 * - E1: 1 stack at battle start; 16% DEF ignore (Fribbels). E2: winning gives 1 SP and Break Effect +30% for 2 turns (Fribbels),
 *   at most once per turn (the script's cooldown ends at any turn's end). E4: +12% more on the Standoff enemy (Fribbels).
 *   E6: the Talent also deals 40% of its own multiple again to the target and 70% of it to each adjacent enemy.
 * - Technique: the first Skill implants the Ultimate's Physical Weakness.
 *
 * Fribbels: its `talentBreakDmgScaling` stays OFF (it would force the enemy broken for the whole Enhanced Basic ATK, its hits
 * included); the kit deals the Talent with `Battle.dealBreakDamage` and applies the 480 cap itself. Its E6 adds a flat 40 points
 * instead of 40% of the multiple (text and script), so the text is followed. `standoffActive` is on only against the Standoff
 * enemy. The kit's multiples are the text's (K11).
 *
 * The turn that "does not end" is modelled as the Skill action followed at once by the Enhanced Basic ATK (the only thing he can
 * do then besides the Ultimate). Cost: no Ultimate can be cast between the two.
 *
 * The Physical Weakness is kept here per enemy: his own toughness then ignores the scenario's list. With a list lacking Physical
 * and another Physical character on the team the kit refuses, since their toughness would be wrong.
 *
 * IN-GAME CHECK: which phase counts down the Physical Weakness and E2's Break Effect (read: the holder's turn end).
 * IN-GAME CHECK: whether the Standoff counts as a debuff on the enemy (read: yes, like other Taunts).
 *
 * NOT MODELLED
 * - Damage he takes: +15% from the Standoff enemy (E4 offsets 12), -30% from the others (B2 Above Snakes). The party has no
 *   per-attacker damage taken multiplier.
 * - The implant's effect on teammates (toughness) and on Weakness Type counts (Anaxa).
 * - Keeping Pocket Trickshot after a won battle (one battle here). Enemies never die (S6).
 * - A second Taunt on the same enemy: the engine holds one, so ending the Standoff clears whatever Taunt is there.
 */

export const MAX_ENERGY = 115
const BASIC_ENERGY = 20
const ENHANCED_ENERGY = 30
const ULT_ENERGY = 5

export const MAX_TRICKSHOT = 3
const STANDOFF_TURNS = 2
const WEAKNESS_TURNS = 2
const POINT_BLANK_ENERGY = 10
const E2_TURNS = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ENHANCED = 60
const TRICKSHOT_TOUGHNESS = 0.5
const TOUGHNESS_ULT = 90
/** 16 x the Basic ATK's 30. */
const TALENT_TOUGHNESS_CAP = 480
const BASIC_SPLIT = [0.3, 0.7]
const ENHANCED_SPLIT = [1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6, 1 / 6]
const ULT_SPLIT = [0.2, 0.8]
const E6_TARGET = 0.4
const E6_ADJACENT = 0.7

const EPSILON = 1e-9

export const PHYSICAL_WEAKNESS = 'boothill.physical_weakness'
export const STANDOFF = 'boothill.standoff'
export const E2_BUFF = 'boothill.e2_break_effect'

/** Multiples and values at the maximum level for this eidolon. */
export function boothillScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    enhanced: eidolon >= 3 ? 2.42 : 2.2,
    ult: eidolon >= 3 ? 4.32 : 4,
    delay: eidolon >= 3 ? 0.42 : 0.4,
    vulnerability: eidolon >= 5 ? 0.33 : 0.3,
    talent: (eidolon >= 5 ? [0.77, 1.32, 1.87] : [0.7, 1.2, 1.7]) as [number, number, number],
  }
}

/** Scales a Break DMG multiple to count at most 480 of the enemy's max toughness (Break DMG grows with 0.5 + toughness / 120). */
export function toughnessCapFactor(maxToughness: number): number {
  return (0.5 + Math.min(TALENT_TOUGHNESS_CAP, maxToughness) / 120) / (0.5 + maxToughness / 120)
}

export const Boothill: Kit = {
  characterId: '1315',
  path: 'Hunt',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = boothillScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '131501', 0),
      enhanced: max.enhanced * lv.ratio('basic', '131508', 0),
      ult: max.ult * lv.ratio('ult', '131503', 0),
      delay: max.delay + lv.delta('ult', '131503', 1),
      vulnerabilityDelta: lv.delta('skill', '131502', 0),
      talent: max.talent.map((v, i) => v * lv.ratio('talent', '131504', i)),
    }
    const standoffId = `${STANDOFF}:${me}`
    const weaknessId = `${PHYSICAL_WEAKNESS}:${me}`
    const e2Id = `${E2_BUFF}:${me}`
    const physicalListed = battle.weaknesses === 'all' || battle.weaknesses.includes('Physical')

    let stacks = 0
    let duel: { enemy: UnitId, breaks: number } | undefined
    /** True while his own Enhanced Basic ATK resolves: the Standoff is settled after it, not between its hits and the Talent. */
    let holding = false
    /** Skill uses in progress (more than one while another kit repeats it). */
    let skillDepth = 0
    let technique = false
    let e2Used = false

    const downed = () => party.get(me).downed

    const endStandoff = () => {
      const ended = duel
      if (!ended) return
      duel = undefined
      timeline.modifiers.remove(me, standoffId)
      timeline.modifiers.remove(ended.enemy, standoffId)
      enemies.setForcedTarget(ended.enemy, undefined)
    }

    const winStack = () => {
      stacks = Math.min(MAX_TRICKSHOT, stacks + 1)
      if (lv.major(3)) party.gainEnergy(me, POINT_BLANK_ENERGY)
      if (e >= 2 && !e2Used) {
        e2Used = true
        battle.gainSkillPoints(1, me)
        timeline.modifiers.apply({ id: e2Id, target: me, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
      }
    }

    const settle = () => {
      if (!duel || duel.breaks === 0) return
      for (let i = 0; i < duel.breaks; i++) winStack()
      endStandoff()
    }

    timeline.bus.on('weaknessBroken', ({ enemy }) => {
      if (duel?.enemy === enemy && !downed()) duel.breaks += 1
    })
    timeline.bus.on('attackResolved', () => {
      if (!holding) settle()
    })
    timeline.bus.on('turnEnd', () => {
      e2Used = false
    })
    // Expiry, and his knockdown (the timeline drops a downed unit's modifiers).
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === standoffId && modifier.target === me) endStandoff()
    })

    const enemyTarget = (target: string | undefined, fallback: UnitId = battle.primary): UnitId => {
      if (target === undefined) return fallback
      if (!enemies.ids.includes(target)) throw new PolicyError(`${me}: "${target}" is not an enemy`)
      return target
    }

    const implanted = (enemy: UnitId) => timeline.modifiers.has(enemy, weaknessId)

    const implant = (enemy: UnitId) => {
      if (!physicalListed) {
        const other = battle.members.find((m) => m.key !== me && m.kit.element === 'Physical')
        if (other) {
          throw new Error(
            `NOT MODELLED: Boothill implants Physical Weakness, which ${other.key}'s attacks should use too, and the battle has no ` +
              `per-enemy weaknesses. Use weaknesses "all" or a list with Physical.`,
          )
        }
      }
      battle.applyDebuff({ id: weaknessId, target: enemy, source: me, duration: { turns: WEAKNESS_TURNS, tick: 'turnEnd' } })
    }

    const normalBasic = (target: UnitId) => {
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{ shape: 'single', target, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_SPLIT, ignoresWeakness: implanted(target) }],
        })
      })
    }

    const talentBreak = (target: UnitId, held: number) => {
      const multiple = s.talent[held - 1]!
      const deal = (enemy: UnitId, share: number) =>
        battle.dealBreakDamage(me, enemy, multiple * share * toughnessCapFactor(enemies.maxToughness(enemy)))
      deal(target, 1)
      if (e >= 6) {
        deal(target, E6_TARGET)
        for (const neighbour of battle.adjacentEnemies(target)) deal(neighbour, E6_ADJACENT)
      }
    }

    const enhancedBasic = (target: UnitId) => {
      battle.performAction(me, 'enhanced_basic', 'basic', () => {
        party.gainEnergy(me, ENHANCED_ENERGY)
        const held = stacks
        holding = true
        try {
          battle.attack({
            attacker: me,
            ability: 'BASIC',
            parts: [{
              shape: 'single',
              target,
              scaling: s.enhanced,
              hit: 0,
              toughness: TOUGHNESS_ENHANCED * (1 + TRICKSHOT_TOUGHNESS * held),
              toughnessHits: ENHANCED_SPLIT,
              ignoresWeakness: implanted(target),
            }],
          })
          if (held > 0 && enemies.isBroken(target)) talentBreak(target, held)
        } finally {
          holding = false
        }
        settle()
      })
    }

    const basic = (target: string | undefined) => {
      if (!duel) return normalBasic(enemyTarget(target))
      const chosen = enemyTarget(target, duel.enemy)
      if (chosen !== duel.enemy) throw new PolicyError(`${me}: the Enhanced Basic ATK can only target the Standoff enemy (${duel.enemy}), not ${chosen}`)
      enhancedBasic(chosen)
    }

    const skill = (target: string | undefined) => {
      if (duel && skillDepth === 0) throw new Error(`${me}: no Skill during the Standoff`)
      const enemy = enemyTarget(target)
      skillDepth += 1
      try {
        battle.performAction(me, 'skill', 'skill', () => {
          battle.spendSkillPoints(1)
          if (technique) {
            technique = false
            implant(enemy)
          }
          endStandoff()
          duel = { enemy, breaks: 0 }
          timeline.modifiers.apply({ id: standoffId, target: me, source: me, duration: { turns: STANDOFF_TURNS, tick: 'turnStart' } })
          battle.applyDebuff({ id: standoffId, target: enemy, source: me })
          enemies.setForcedTarget(enemy, me)
        })
      } finally {
        skillDepth -= 1
      }
      // The turn does not end. A repeat of the Skill (depth above 0) leaves the attack to the original.
      if (skillDepth === 0 && duel) enhancedBasic(duel.enemy)
    }

    const canUltimate = () => !downed() && party.get(me).energy >= MAX_ENERGY - EPSILON

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: { kind: 'skill', canUse: () => !duel && battle.skillPoints >= 1, use: skill },
        ultimate: {
          kind: 'ultimate',
          canUse: canUltimate,
          use: (target) => {
            if (!canUltimate()) throw new Error(`${me}: the Ultimate needs ${MAX_ENERGY} energy`)
            const enemy = enemyTarget(target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
              party.gainEnergy(me, ULT_ENERGY)
              implant(enemy)
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'single', target: enemy, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT, toughnessHits: ULT_SPLIT, ignoresWeakness: true }],
              })
              timeline.delay(enemy, s.delay)
            })
          },
        },
      },

      quantities: {
        standoff: () => duel !== undefined,
        pocket_trickshot: () => stacks,
      },

      attackerState: (enemy) => {
        const standoff = duel?.enemy === enemy
        const injected: InjectedBuff[] = []
        if (standoff && s.vulnerabilityDelta !== 0) {
          injected.push({ stat: 'VULNERABILITY', value: s.vulnerabilityDelta, target: 'self', label: 'Standoff at its level' })
        }
        return {
          characterConditionals: {
            standoffActive: standoff,
            pocketTrickshotStacks: stacks,
            beToCritBoost: lv.major(1),
            talentBreakDmgScaling: false,
            e1DefShred: true,
            e2BeBuff: timeline.modifiers.has(me, e2Id),
            e4TargetStandoffVulnerability: true,
            e6AdditionalBreakDmg: false,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (e >= 1) stacks = 1
        technique = techniques
      },
    }
  },
}
