import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Luka (1111), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1111`) and ability script
 * (`ability-script.mjs 1111`). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1100/Luka.ts.
 * Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 130. Basic ATK: 100% (110%), +20 energy, +1 Skill Point, then +1 Fighting Will. With 2 or more Fighting Will the
 *   Basic ATK is Sky-Shatter Fist instead: consumes 2, gives none; 3 punches of 20% (22%), each with B3's 50% chance of one
 *   more (expected 4.5 punches; script: an extra one does not roll again), and an uppercut of 80% (88%); toughness 60 split
 *   12 / 9 / 9 and 30 (script), extra punches none; +20 energy, +1 Skill Point.
 * - Skill: 120% (132%), +30 energy, -1 Skill Point, then Bleed for 3 turns, then +1 Fighting Will. Bleed: at the enemy's turn
 *   start min(24% of its Max HP, 338% (371.8%) of ATK).
 * - Ultimate: costs 130, then +5; +2 Fighting Will, then DMG taken +20% (21.6%) for 3 turns, then 330% (356.4%).
 * - Talent: after the uppercut hits a Bleeding enemy, its Bleed deals 85% (88.4%) at once. Battle starts with 1 Fighting Will,
 *   at most 4.
 * - B1 (Skill dispels a buff): enemies carry none. B2: 3 energy per Fighting Will obtained. E2: +1 Fighting Will before the
 *   Skill's hit on a Physical-weak enemy. E4: +5% ATK per Fighting Will obtained, at most 4 (Fribbels `e4TalentStacks`); the
 *   starting one is not "obtained" (script: set, not added). E1: acting on a Bleeding enemy, +15% DMG for 2 turns (before the
 *   action's own hits). E6: after the uppercut, the Bleed deals 8% once for every punch (4.5 instances expected).
 * - Technique: Bleed on a random enemy (expected value) and +1 Fighting Will.
 *
 * IN-GAME CHECK: whether the starting Fighting Will counts for E4 (read as no, script).
 * IN-GAME CHECK: when the Ultimate's vulnerability counts down (read as the enemy's turn end).
 *
 * NOT MODELLED:
 * - E2 with a Physical weakness implanted by anything but Boothill.
 * - The technique's own damage.
 * - Weakness Break Bleed (K7b).
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const B2_ENERGY = 3

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ENHANCED = 60
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const ENHANCED_HITS = [0.2, 0.15, 0.15, 0.5]

const MAX_WILL = 4
const START_WILL = 1
const ULT_WILL = 2
const ENHANCE_COST = 2
const PUNCHES = 3
const EXTRA_PUNCH_CHANCE = 0.5
const BLEED_TURNS = 3
const BLEED_HP = 0.24
const VULN_TURNS = 3
const E1_TURNS = 2
const E1_DMG = 0.15
const E6_SHARE = 0.08

/** Ids before `:<his key>`. */
export const BLEED = 'luka.bleed'
export const VULN = 'luka.ult_vuln'
export const E1_BUFF = 'luka.e1'

export function lukaScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1.0,
    punch: eidolon >= 5 ? 0.22 : 0.2,
    uppercut: eidolon >= 5 ? 0.88 : 0.8,
    skill: eidolon >= 3 ? 1.32 : 1.2,
    bleedCap: eidolon >= 3 ? 3.718 : 3.38,
    ult: eidolon >= 5 ? 3.564 : 3.3,
    detonate: eidolon >= 3 ? 0.884 : 0.85,
  }
}

export const Luka: Kit = {
  characterId: '1111',
  path: 'Nihility',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = lukaScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '111101', 0),
      punch: base.punch * lv.ratio('basic', '111108', 0),
      uppercut: base.uppercut * lv.ratio('basic', '111108', 1),
      skill: base.skill * lv.ratio('skill', '111102', 0),
      bleedCap: base.bleedCap * lv.ratio('skill', '111102', 3),
      ult: base.ult * lv.ratio('ult', '111103', 0),
      detonate: base.detonate * lv.ratio('talent', '111104', 1),
    }
    const vulnDelta = lv.delta('ult', '111103', 2)

    const bleed = `${BLEED}:${me}`
    const vuln = `${VULN}:${me}`
    const e1Buff = `${E1_BUFF}:${me}`

    let will = START_WILL
    /** Fighting Will obtained over the battle, for E4. */
    let obtained = 0
    /** While Sky-Shatter Fist resolves: its Fighting Will is already spent. */
    let enhancing = false

    const punches = PUNCHES * (1 + (lv.major(3) ? EXTRA_PUNCH_CHANCE : 0))

    const deal = kernelDot(battle, me, bleed, (enemy) =>
      Math.min(s.bleedCap, (BLEED_HP * battle.enemyHp(enemy).max) / battle.combatStats(me).ATK))
    battle.dots.define(bleed, { types: ['bleed'], deal })

    const gain = (n: number) => {
      const added = Math.min(n, MAX_WILL - will)
      if (added <= 0) return
      will += added
      obtained += added
      if (lv.major(2)) battle.party.gainEnergy(me, B2_ENERGY * added)
    }

    const applyBleed = (enemy: UnitId, chance = 1) =>
      battle.applyDebuff({ id: bleed, target: enemy, source: me, chance, duration: { turns: BLEED_TURNS, tick: 'turnStart' } })

    /** E1, at the start of an action: the chance the target is Bleeding is the chance of the buff. */
    const armE1 = (enemy: UnitId) => {
      if (e < 1) return
      const chance = battle.dots.chance(enemy, 'bleed')
      if (chance > 0) {
        timeline.modifiers.apply({ id: e1Buff, target: me, source: me, chance, duration: { turns: E1_TURNS, tick: 'turnEnd' } })
      }
    }

    /** Every Bleed on the enemy, his or another's, deals `share` of its damage at once. */
    const detonate = (enemy: UnitId, share: number) => battle.dots.detonate(enemy, share, me, 'bleed')
    /** The half punch of the expected 4.5: an instance of his own Bleed with chance `weight`, so that what counts instances counts half. */
    const detonateOwn = (enemy: UnitId, share: number, weight: number) => {
      const chance = battle.presence(enemy, bleed) * weight
      if (chance > 0) battle.dots.extra(enemy, me, bleed, chance, () => deal(enemy, share * weight), ['bleed'])
    }

    const physicalWeak = (enemy: UnitId) => {
      const { weaknesses } = battle
      if (weaknesses === 'all' || weaknesses.includes('Physical')) return true
      return timeline.modifiers.on(enemy).some((m) => m.id.startsWith('boothill.physical_weakness'))
    }

    const enhanced = () => will >= ENHANCE_COST

    const enhancedBasic = () =>
      battle.performAction(me, 'enhanced_basic', 'basic', () => {
        const target = battle.primary
        armE1(target)
        will -= ENHANCE_COST
        battle.gainSkillPoints(1)
        battle.party.gainEnergy(me, BASIC_ENERGY)
        enhancing = true
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{
            shape: 'single',
            scaling: punches * s.punch + s.uppercut,
            target,
            hit: 0,
            toughness: TOUGHNESS_ENHANCED,
            toughnessHits: ENHANCED_HITS,
          }],
        })
        enhancing = false
        detonate(target, s.detonate)
        if (e >= 6) {
          const whole = Math.floor(punches)
          for (let i = 0; i < whole; i++) detonate(target, E6_SHARE)
          if (punches > whole) detonateOwn(target, E6_SHARE, punches - whole)
        }
      })

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        const target = battle.primary
        armE1(target)
        battle.gainSkillPoints(1)
        battle.party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
        gain(1)
      })

    const enemyState = (enemy: UnitId) => {
      const vulnerable = certain(battle.presence(enemy, vuln))
      return {
        characterConditionals: { targetUltDebuffed: vulnerable },
        injectedBuffs: vulnerable ? levelBuff('VULNERABILITY', vulnDelta, 'team', 'Luka Ultimate') : [],
      }
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => (enhanced() ? enhancedBasic() : basic()),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              const target = battle.primary
              armE1(target)
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              if (e >= 2 && physicalWeak(target)) gain(1)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: s.skill, target, hit: 0, toughness: TOUGHNESS_SKILL }] })
              applyBleed(target)
              gain(1)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              const target = battle.primary
              armE1(target)
              battle.party.setEnergy(me, 0)
              battle.party.gainEnergy(me, ULT_ENERGY)
              gain(ULT_WILL)
              battle.applyDebuff({ id: vuln, target, source: me, duration: { turns: VULN_TURNS, tick: 'turnEnd' } })
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', scaling: s.ult, target, hit: 0, toughness: TOUGHNESS_ULT }] })
            }),
        },
      },

      quantities: {
        fighting_will: () => will,
        enhanced_basic: enhanced,
        /** The chance the primary target is Bleeding, by anything. */
        bleeding: () => battle.dots.chance(battle.primary, 'bleed'),
      },

      attackerState: (enemy) => {
        const state = enemyState(enemy)
        // A self buff of uncertain presence is priced at its expected value, not by the enemy's debuff states.
        const e1 = E1_DMG * timeline.modifiers.presence(me, e1Buff)
        return {
          characterConditionals: {
            ...state.characterConditionals,
            e1TargetBleeding: false,
            // Fribbels' defaults are the enhanced attack with 3 extra hits; the kit's parts carry their own multiple.
            basicEnhanced: enhancing || enhanced(),
            basicEnhancedExtraHits: punches - PUNCHES,
            e4TalentStacks: e >= 4 ? Math.min(MAX_WILL, obtained) : 0,
            tickCoefficient: 1,
          },
          injectedBuffs: [
            ...state.injectedBuffs,
            ...(e1 > 0 ? [{ stat: 'DMG_PERCENT' as const, value: e1, target: 'self' as const, label: 'Luka E1' }] : []),
          ],
        }
      },

      teammateState: (_attacker, enemy) => enemyState(enemy),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        const enemies = battle.enemies.ids
        for (const enemy of enemies) applyBleed(enemy, 1 / enemies.length)
        gain(1)
      },
    }
  },
}
