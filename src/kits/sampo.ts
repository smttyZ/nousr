import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Sampo (1108), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1108`) and ability script
 * (`ability-script.mjs 1108`). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1100/Sampo.ts.
 * Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 120. Basic ATK: 100% (110%) in three hits of 30 / 30 / 40% (script), +20 energy, +1 Skill Point. Skill: 56%
 *   (61.6%) on the primary, then 4 more hits (E1: 5) on random enemies, +6 energy a hit (script), -1 Skill Point. Ultimate:
 *   costs 120, then +5; 160% (172.8%) to all in four hits (script), then +30% (32%) DoT taken for 2 turns.
 * - Talent: every hit of his (script: `OnAfterHit`; debuffs always land) gives 1 Wind Shear stack, 3 turns, at most 5. Each
 *   enemy turn the Wind Shear deals 52% (57.2%) ATK per stack. E6: +15% to that.
 * - Traces: B1 Wind Shear lasts 1 turn longer. B2 his Ultimate regenerates 10 more energy. B3 Wind Shear enemies deal 15% less
 *   DMG to him (set from the attacking enemy's chance to have any Wind Shear, `enemyAttack`).
 * - E4: a Skill hit on an enemy with 5 stacks of his Wind Shear makes it take 8% of that Wind Shear's DMG (an added DoT
 *   instance, `Dots.extra`, at the chance it had 5 stacks before that hit).
 * - Technique: every enemy's action is delayed 25% at the start of battle.
 *
 * Wind Shear is one debuff per enemy (`sampo.wind_shear:<key>`). The chance of each stack count 0 to 5 is kept here, so a
 * bounce hit that lands with 1/N adds its stack at that chance, the DoT deals the expected count, and E4 reads the chance
 * of 5 exactly. The bounce is priced as the Skill's one attack; its hits then give their stacks one by one.
 *
 * IN-GAME CHECK: whether the Basic ATK's and Ultimate's several hits each give a stack (read as yes, script).
 * IN-GAME CHECK: E4 with another character's Wind Shear at 5 or more stacks (the script looks at any Wind Shear's layers).
 * IN-GAME CHECK: when the DoT-taken debuff counts down (read as the enemy's turn end).
 *
 * NOT MODELLED:
 * - E2 (needs an enemy to be defeated; enemies never die, S6).
 * - E4 set off by, or dealing, another character's Wind Shear (Black Swan's Arcana), which waits for the in-game check above.
 * - The technique's Blind on the overworld.
 * - Wind Shear appearing between the hits of one attack: the attack is priced as one, before any of its stacks, so its later
 *   hits miss what reads the DoT (Prisoner in Deep Confinement, a first Wind Shear only).
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_HIT_ENERGY = 6
const ULT_ENERGY = 5
const B2_ENERGY = 10

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_BOUNCE = 15
const TOUGHNESS_ULT = 60
const BASIC_HITS = [0.3, 0.3, 0.4]
const ULT_HITS = [0.25, 0.25, 0.25, 0.25]

const SHEAR_TURNS = 3
const MAX_STACKS = 5
const TAKEN_TURNS = 2
const E4_SHARE = 0.08
const E6_DOT = 0.15
const TRACE_REDUCTION = 0.15
const TECHNIQUE_DELAY = 0.25

/** Ids before `:<his key>`. */
export const WIND_SHEAR = 'sampo.wind_shear'
export const WIND_SHEAR_E4 = 'sampo.wind_shear_e4'
export const DOT_TAKEN = 'sampo.dot_taken'

export function sampoScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 0.616 : 0.56,
    ult: eidolon >= 5 ? 1.728 : 1.6,
    dotTaken: eidolon >= 5 ? 0.32 : 0.3,
    dot: eidolon >= 5 ? 0.572 : 0.52,
    extraHits: eidolon >= 1 ? 5 : 4,
  }
}

export const Sampo: Kit = {
  characterId: '1108',
  path: 'Nihility',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = sampoScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '110801', 0),
      skill: base.skill * lv.ratio('skill', '110802', 1),
      ult: base.ult * lv.ratio('ult', '110803', 0),
      dot: base.dot * lv.ratio('talent', '110804', 1) + (e >= 6 ? E6_DOT : 0),
    }
    const takenDelta = lv.delta('ult', '110803', 1)
    const turns = SHEAR_TURNS + (lv.major(1) ? 1 : 0)

    const shear = `${WIND_SHEAR}:${me}`
    const e4Id = `${WIND_SHEAR_E4}:${me}`
    const taken = `${DOT_TAKEN}:${me}`

    /** Per enemy with any: the chance of each stack count, 0 to 5. */
    const stackChances = new Map<UnitId, number[]>()
    const chances = (enemy: UnitId) => stackChances.get(enemy) ?? [1, 0, 0, 0, 0, 0]
    const expected = (enemy: UnitId) => chances(enemy).reduce((sum, p, k) => sum + p * k, 0)
    /** Expected stacks when there is any. */
    const whenPresent = (enemy: UnitId) => {
      const present = 1 - chances(enemy)[0]!
      return present > 0 ? expected(enemy) / present : 0
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === shear) stackChances.delete(modifier.target)
    })

    /** One hit's stack on `enemy`, the hit landing there with probability `chance`. */
    const addStack = (enemy: UnitId, chance = 1) => {
      const before = chances(enemy)
      const after = before.map((p) => p * (1 - chance))
      before.forEach((p, k) => (after[Math.min(MAX_STACKS, k + 1)]! += p * chance))
      stackChances.set(enemy, after)
      battle.applyDebuff({ id: shear, target: enemy, source: me, chance, duration: { turns, tick: 'turnStart' } })
    }

    battle.dots.define(shear, { types: ['windShear'], deal: kernelDot(battle, me, shear, (enemy) => s.dot * whenPresent(enemy)) })

    /** E4, before the Skill hit that lands on `enemy` with probability `chance` gives its stack. */
    const rupture = (enemy: UnitId, chance: number) => {
      const full = chances(enemy)[MAX_STACKS]! * chance
      if (e < 4 || !(full > 0)) return
      battle.dots.extra(enemy, me, e4Id, full, () =>
        battle.attack({
          attacker: me,
          ability: 'DOT',
          parts: [{ shape: 'single', target: enemy, scaling: s.dot * MAX_STACKS * E4_SHARE * full, hit: 0, additional: true }],
        }), ['windShear'])
    }

    // B3: the reduction against the enemy about to attack.
    timeline.bus.on('enemyAttack', ({ enemy }) => {
      if (lv.major(3)) battle.party.setDamageReduction(me, `${me}.spice_up`, TRACE_REDUCTION * battle.dots.chance(enemy, 'windShear'))
    })

    const enemyState = (enemy: UnitId) => {
      const debuffed = certain(battle.presence(enemy, taken))
      return {
        characterConditionals: { targetDotTakenDebuff: debuffed },
        injectedBuffs: debuffed ? levelBuff('VULNERABILITY', takenDelta, 'team', 'Sampo Ultimate', { damageType: 'DOT' }) : [],
      }
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              const target = battle.primary
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_HITS }],
              })
              for (const _ of BASIC_HITS) addStack(target)
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_HIT_ENERGY * (1 + base.extraHits))
              const target = battle.primary
              const enemies = battle.enemies.ids
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [
                  { shape: 'single', scaling: s.skill, target, hit: 0, toughness: TOUGHNESS_SKILL },
                  { shape: 'bounce', scaling: s.skill, hits: base.extraHits, hit: 0, toughness: TOUGHNESS_BOUNCE },
                ],
              })
              rupture(target, 1)
              addStack(target)
              for (let h = 0; h < base.extraHits; h++) {
                for (const enemy of enemies) {
                  rupture(enemy, 1 / enemies.length)
                  addStack(enemy, 1 / enemies.length)
                }
              }
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              battle.party.gainEnergy(me, ULT_ENERGY + (lv.major(2) ? B2_ENERGY : 0))
              const enemies = battle.enemies.ids
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT, toughnessHits: ULT_HITS }],
              })
              for (const enemy of enemies) {
                for (const _ of ULT_HITS) addStack(enemy)
                battle.applyDebuff({ id: taken, target: enemy, source: me, duration: { turns: TAKEN_TURNS, tick: 'turnEnd' } })
              }
            }),
        },
      },

      quantities: {
        /** Expected Wind Shear stacks of his on the primary target. */
        wind_shear: () => expected(battle.primary),
      },

      attackerState: (enemy) => {
        const state = enemyState(enemy)
        return {
          ...state,
          characterConditionals: {
            ...state.characterConditionals,
            skillExtraHits: base.extraHits,
            targetWindShear: true,
            tickCoefficient: 1,
          },
        }
      },

      teammateState: (_attacker, enemy) => enemyState(enemy),

      onBattleStart: ({ techniques }) => {
        if (techniques) for (const enemy of battle.enemies.ids) timeline.delay(enemy, TECHNIQUE_DELAY)
      },
    }
  },
}
