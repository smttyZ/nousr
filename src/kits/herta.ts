import type { Battle, HitPart, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Herta (1013; not The Herta), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1013`), the ability script
 * (`ability-script.mjs 1013`) and Fribbels' `conditionals/character/1000/Herta.ts`. Erudition, Ice, 110 energy.
 *
 * - Basic ATK: 100% (110% at E3), +20 energy, +1 SP, toughness 30.
 * - Skill: -1 SP, +30 energy, 100% AoE (110% at E3), toughness 30; DMG +20% against enemies at 50% HP or more (B1: +25% more).
 * - Ultimate (110 energy, +5): 200% AoE (216% at E5), toughness 60. B3: +20% against Frozen enemies.
 * - Talent: when an ally's attack brings an enemy to 50% HP or less, Follow-Up on all enemies: 40% (43% at E5), +5 energy,
 *   toughness 15.
 * - Technique: ATK +40% for 3 turns. Its own damage does not exist.
 * - E1: Basic ATK against an enemy at 50% HP or less adds 40% ATK Additional DMG. E2: CRIT Rate +3% per Talent trigger (max 5).
 *   E4: Talent DMG +10%. E6: ATK +25% for 1 turn after the Ultimate.
 * - B2 is Crowd Control resistance: nothing to model.
 *
 * Readings:
 * - Each enemy counts once, when its HP first reaches 50% (script: a flag cleared only if its HP rises above 50% again;
 *   enemies here never heal). One Follow-Up action holds one "spin" per counted enemy, including enemies her own spins
 *   bring down (script loop). Each spin gives +5 energy, 15 toughness and an E2 stack
 *   (IN-GAME CHECK below).
 * - The Skill is two hits (30% / 70% of the damage and toughness), each checking the enemy's HP on its own (script), so the
 *   second can lose the +45% the first one had.
 * - E1 checks the HP before the Basic ATK hits (script: OnBeforeHit).
 * - A DoT tick that brings an enemy to 50% marks it but does not count: the text says "ally target's attack".
 *
 * Text and script differ: the script's HP listener takes any damage from an ally, DoT included. Built: the text.
 *
 * What cannot be known: how often the Talent fires depends on the enemies' real HP, how many there are and how many waves
 * come. The sim uses the profile's HP, never heals or removes an enemy, and deals expected damage, so each enemy crosses
 * 50% exactly once, at a moment set by the team's average damage. In the game every new enemy is another trigger.
 *
 * The Talent and the Skill read enemy HP: an enemy profile without "hp" is refused.
 *
 * IN-GAME CHECK: does an attack by a summon (Lightning-Lord) count as an "ally target's attack"? Built: yes (the script's
 * listener takes anything on the team's side).
 * IN-GAME CHECK: does a DoT tick that brings an enemy to 50% set off the Talent? Built: no.
 * IN-GAME CHECK: does each spin of one Follow-Up give 5 energy and a stack of Keep the Ball Rolling? Built: yes.
 *
 * NOT MODELLED:
 * - Waves and enemy deaths (so no second crossing per enemy slot).
 * - A crossing caused by damage dealt after her listener ran (another character's Additional DMG) waits for the next attack.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 5

const E1_MULTIPLE = 0.4
export const MAX_E2_STACKS = 5
const E6_TURNS = 1
const TECHNIQUE_TURNS = 3
const HP_THRESHOLD = 0.5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_FUA = 15

/** The script's two Skill hits. */
const SKILL_SPLIT = [0.3, 0.7] as const

const EPS = 1e-9

export const TECHNIQUE_MODIFIER = 'herta.technique'
export const E6_MODIFIER = 'herta.e6_atk'

/** Ability numbers by eidolon (E3: Skill and Basic ATK; E5: Ultimate and Talent). */
export function hertaScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l3 ? 1.1 : 1,
    skill: l3 ? 1.1 : 1,
    ult: l5 ? 2.16 : 2,
    fua: l5 ? 0.43 : 0.4,
  }
}

export const Herta: Kit = {
  characterId: '1013',
  path: 'Erudition',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = hertaScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '101301', 0),
      skill: max.skill * lv.ratio('skill', '101302', 0),
      ult: max.ult * lv.ratio('ult', '101303', 0),
      fua: max.fua * lv.ratio('talent', '101304', 1),
    }

    /** Enemies that have already reached 50% HP. */
    const crossed = new Set<UnitId>()
    /** Counted crossings not yet answered with a spin. */
    let spins = 0
    let e2Stacks = 0
    let launching = false
    /** Actions in progress that have attacked, by action serial. */
    const attacked = new Set<number>()

    const standing = () => !party.get(me).downed

    const hpShare = (enemy: UnitId) => {
      const { current, max: full } = battle.enemyHp(enemy)
      return current / full
    }

    timeline.bus.on('damageDealt', (dealt: EngineEvents['damageDealt']) => {
      if (crossed.has(dealt.enemy) || hpShare(dealt.enemy) > HP_THRESHOLD + EPS) return
      crossed.add(dealt.enemy)
      if (dealt.ability !== 'DOT') spins += 1
    })

    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (serial !== undefined && attack.parts.some((p) => p.additional !== true)) attacked.add(serial)
    })

    const followUp = () => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        // Crossings by these spins are answered in this same Follow-Up.
        while (spins > 0) {
          spins -= 1
          if (e >= 2) e2Stacks = Math.min(MAX_E2_STACKS, e2Stacks + 1)
          battle.attack({ attacker: me, ability: 'FUA', parts: [{ shape: 'aoe', scaling: s.fua, hit: 0, toughness: TOUGHNESS_FUA }] })
          party.gainEnergy(me, FUA_ENERGY)
        }
      })
    }

    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      if (!attacked.delete(action.serial) || action.kind === 'trigger') return
      if (launching || spins === 0 || !standing() || party.isDeparted(me)) return
      launching = true
      try {
        followUp()
      } finally {
        launching = false
      }
    })

    const skillHit = (share: number): HitPart => ({ shape: 'aoe', scaling: s.skill * share, hit: 0, toughness: TOUGHNESS_SKILL * share })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              const low = e >= 1 && hpShare(battle.primary) <= HP_THRESHOLD + EPS
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [
                  { shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC },
                  ...(low ? [{ shape: 'single' as const, scaling: E1_MULTIPLE, hit: 1, additional: true }] : []),
                ],
              })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              for (const share of SKILL_SPLIT) battle.attack({ attacker: me, ability: 'SKILL', parts: [skillHit(share)] })
            }),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              if (e >= 6) {
                modifiers.apply({ id: E6_MODIFIER, target: me, source: me, duration: { turns: E6_TURNS, tick: 'turnEnd', countApplicationTurn: true } })
              }
            }),
        },
      },

      quantities: {
        pending_spins: () => spins,
        e2_stacks: () => e2Stacks,
        enemies_at_half: () => crossed.size,
      },

      attackerState: (enemy) => {
        const { current, max: full } = battle.enemyHp(enemy)
        const high = current >= HP_THRESHOLD * full - EPS
        const injected: InjectedBuff[] = []
        // Fribbels always gives B1's extra 25%.
        if (!lv.major(1) && high) injected.push({ stat: 'DMG_PERCENT', value: -0.25, target: 'self', damageType: 'SKILL', label: 'Efficiency locked' })
        return {
          characterConditionals: {
            fuaStacks: 1,
            techniqueBuff: modifiers.has(me, TECHNIQUE_MODIFIER),
            targetFrozen: lv.major(3) && battle.enemies.isFrozen(enemy),
            e2TalentCritStacks: e2Stacks,
            e6UltAtkBuff: e >= 6 && modifiers.has(me, E6_MODIFIER),
            enemyHpGte50: high,
            enemyHpLte50: e >= 1 && current <= HP_THRESHOLD * full + EPS,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (techniques) modifiers.apply({ id: TECHNIQUE_MODIFIER, target: me, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
      },
    }
  },
}
