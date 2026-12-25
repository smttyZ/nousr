import type { Battle, HitPart, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import { enemyHitChances } from '../battle/hitProbability'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Himeko (1003; not Himeko • Nova), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1003`), the ability
 * script (`ability-script.mjs 1003`) and Fribbels' `conditionals/character/1000/Himeko.ts`. Erudition, Fire, 120 energy.
 *
 * - Basic ATK: 100% (110% at E3), +20 energy, +1 SP, toughness 30.
 * - Skill: -1 SP, +30 energy, blast 200% / 80% adjacent (220% / 88% at E3), toughness 60 / 30.
 * - Ultimate (120 energy, +5): 230% AoE (248.4% at E5), toughness 60.
 * - Talent: +1 Charge when an enemy is Weakness Broken (max 3; 1 at battle start). Fully charged, after an ally attacks:
 *   Follow-Up on all enemies, 140% (154% at E5), consumes all Charge, +10 energy, toughness 30.
 * - B1: after she attacks, Burn (30% ATK DoT, 2 turns) on the enemies hit. B2: Skill DMG +20% against Burned enemies.
 *   B3: CRIT Rate +15% at 80% HP or more.
 * - Technique: enemies take 10% more Fire DMG for 2 of their turns. Its own damage is left out.
 * - E1: SPD +20% for 2 turns from the Talent's Follow-Up. E2: DMG +15% against enemies at 50% HP or less.
 *   E4: her Skill breaking an enemy gives 1 more Charge. E6: the Ultimate deals 2 more hits of 40% of its multiple on random
 *   enemies (no toughness).
 *
 * Readings taken from the script:
 * - The Basic ATK's hit split is 40/60%, the Follow-Up's 20/20/20/40%; the Skill's main target splits 20/20/5x4/40%, the adjacent ones 20/20/60%.
 * - "An ally performs an attack" has no exclusion for summons or memosprites in the script, so their attacks count.
 * - Her own Follow-Up never sets off the next one; Charge it wins by breaking waits for the next attack.
 * - E1 starts before the Follow-Up's damage.
 *
 * Text and script differ: for a broken enemy of Elite rank or higher the script gives all 3 Charges at once; the text says
 * "gains 1 point of Charge". Built: the text (1 per break).
 *
 * Expected value: a Burn applied by a random E6 hit is present with the chance that hit reached the enemy.
 *
 * E2 reads enemy HP: from E2 an enemy profile without "hp" is refused.
 *
 * IN-GAME CHECK: does breaking an Elite or Boss give Himeko 1 Charge (text) or all 3 (script)? Built: 1.
 * IN-GAME CHECK: does an attack by a memosprite or a summon (Lightning-Lord) set off the full Talent? Built: yes.
 *
 * NOT MODELLED:
 * - The Ultimate's +5 energy per enemy defeated (enemies never die).
 * - The Technique's attack damage, and Charge from enemies entering in later waves (waves are not modelled).
 * - The Talent does not fire between an attack and a break that is not part of an attack (nothing in the sim does that).
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 10

export const MAX_CHARGE = 3
const BURN_MULTIPLE = 0.3
const BURN_TURNS = 2
const TECHNIQUE_TURNS = 2
const TECHNIQUE_VULNERABILITY = 0.1
const E1_SPD = 0.2
const E1_TURNS = 2
const E6_HITS = 2
const E6_SHARE = 0.4

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_FUA = 30

const BASIC_SPLIT = [0.4, 0.6] as const
const FUA_SPLIT = [0.2, 0.2, 0.2, 0.4] as const
const SKILL_SPLIT = [0.2, 0.2, 0.05, 0.05, 0.05, 0.05, 0.4] as const
const SKILL_ADJACENT_SPLIT = [0.2, 0.2, 0.6] as const

const EPS = 1e-9

export const BURN = 'himeko.burn'
export const TECHNIQUE_DEBUFF = 'himeko.technique'
export const E1_MODIFIER = 'himeko.e1_spd'

/** Ability numbers by eidolon (E3: Skill and Basic ATK; E5: Ultimate and Talent). */
export function himekoScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l3 ? 1.1 : 1,
    skill: l3 ? 2.2 : 2,
    skillAdjacent: l3 ? 0.88 : 0.8,
    ult: l5 ? 2.484 : 2.3,
    fua: l5 ? 1.54 : 1.4,
  }
}

export const Himeko: Kit = {
  characterId: '1003',
  path: 'Erudition',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = himekoScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '100301', 0),
      skill: max.skill * lv.ratio('skill', '100302', 0),
      skillAdjacent: max.skillAdjacent * lv.ratio('skill', '100302', 1),
      ult: max.ult * lv.ratio('ult', '100303', 0),
      fua: max.fua * lv.ratio('talent', '100304', 0),
    }

    let charge = 0
    /** Whether her own Skill is running (E4). */
    let skilling = false
    let launching = false
    /** The attacks of each action in progress, by action serial (Additional DMG and DoT parts left out). */
    const pending = new Map<number, HitPart[][]>()

    const standing = () => !party.get(me).downed

    battle.dots.define(BURN, { types: ['burn'], deal: kernelDot(battle, me, BURN, () => BURN_MULTIPLE) })

    const gainCharge = (n: number) => {
      charge = Math.min(MAX_CHARGE, charge + n)
    }

    /** B1: Burn on every enemy the attacks of one action reached, with the chance it was reached. */
    const burn = (attacks: HitPart[][]) => {
      const chances = enemyHitChances({ attacks, enemies: battle.enemies.ids, primary: battle.primary })
      for (const enemy of battle.enemies.ids) {
        const chance = chances[enemy]!
        if (chance <= EPS) continue
        battle.applyDebuff({ id: BURN, target: enemy, source: me, chance, duration: { turns: BURN_TURNS, tick: 'turnStart' } })
      }
    }

    const followUp = () => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        charge = 0
        if (e >= 1) modifiers.apply({ id: E1_MODIFIER, target: me, source: me, spdPct: E1_SPD, duration: { turns: E1_TURNS, tick: 'turnEnd' } })
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{ shape: 'aoe', scaling: s.fua, hit: 0, toughness: TOUGHNESS_FUA, toughnessHits: FUA_SPLIT }],
        })
        party.gainEnergy(me, FUA_ENERGY)
      })
    }

    timeline.bus.on('weaknessBroken', ({ attacker }) => {
      if (!standing()) return
      gainCharge(e >= 4 && skilling && attacker === me ? 2 : 1)
    })

    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined) return
      const parts = attack.parts.filter((p) => p.additional !== true)
      if (parts.length === 0) return
      const list = pending.get(serial) ?? []
      list.push([...parts])
      pending.set(serial, list)
    })

    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      const attacks = pending.get(action.serial)
      pending.delete(action.serial)
      if (attacks === undefined || action.kind === 'trigger' || !standing()) return
      const own = action.actor === me && action.summon === undefined
      if (own && lv.major(1)) burn(attacks)
      if (launching || charge < MAX_CHARGE - EPS || party.isDeparted(me)) return
      launching = true
      try {
        followUp()
      } finally {
        launching = false
      }
    })

    const hpShare = () => {
      const unit = party.get(me)
      return unit.hp / unit.maxHp
    }

    const enemyHalf = (enemy: UnitId) => {
      const { current, max: full } = battle.enemyHp(enemy)
      return current <= 0.5 * full
    }

    const techniqueBuffs = (element: string, enemy: UnitId): InjectedBuff[] =>
      element === 'Fire' && modifiers.has(enemy, TECHNIQUE_DEBUFF)
        ? [{ stat: 'VULNERABILITY', value: TECHNIQUE_VULNERABILITY, target: 'team', label: 'Himeko Incomplete Combustion' }]
        : []

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_SPLIT }] })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              skilling = true
              try {
                battle.attack({
                  attacker: me,
                  ability: 'SKILL',
                  parts: [
                    { shape: 'single', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL, toughnessHits: SKILL_SPLIT },
                    ...battle.adjacentEnemies(battle.primary).map((target) => ({
                      shape: 'single' as const,
                      target,
                      scaling: s.skillAdjacent,
                      hit: 0,
                      toughness: TOUGHNESS_SKILL_ADJACENT,
                      toughnessHits: SKILL_ADJACENT_SPLIT,
                    })),
                  ],
                })
              } finally {
                skilling = false
              }
            }),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [
                  { shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT },
                  ...(e >= 6 ? [{ shape: 'bounce' as const, hits: E6_HITS, scaling: E6_SHARE * s.ult, hit: 0 }] : []),
                ],
              })
            }),
        },
      },

      quantities: {
        charge: () => charge,
      },

      attackerState: (enemy) => {
        const injected = techniqueBuffs('Fire', enemy)
        return {
          characterConditionals: {
            targetBurned: lv.major(2) && battle.dots.chance(enemy, 'burn') > 0,
            selfCurrentHp80Percent: lv.major(3) && hpShare() >= 0.8,
            e1TalentSpdBuff: e >= 1 && modifiers.has(me, E1_MODIFIER),
            e2EnemyHp50DmgBoost: e >= 2 && enemyHalf(enemy),
            // The E6 hits are parts of the attack, so Fribbels must not add them to the Ultimate's multiple.
            e6UltExtraHits: 0,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member, enemy: UnitId): TeammateState => {
        const injected = techniqueBuffs(attacker.kit.element, enemy)
        return injected.length > 0 ? { injectedBuffs: injected } : {}
      },

      onBattleStart: ({ techniques }) => {
        gainCharge(1)
        if (!techniques) return
        for (const enemy of battle.enemies.ids) {
          battle.applyDebuff({ id: TECHNIQUE_DEBUFF, target: enemy, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnStart' } })
        }
      },
    }
  },
}
