import { certain } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { InjectedBuff } from '../kernel/types'
import type { Kit, KitInstance } from './kit'

/**
 * Pela (1106), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1106`). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1100/Pela.ts. Path Nihility (the game data's "Warlock"), Ice.
 *
 * - Energy 110. Basic ATK: 100% ATK (110% at E3), +20 energy, +1 Skill Point, toughness 30.
 * - Skill (Frostbite): removes 1 buff, then 210% ATK (231% at E3), +30 energy, -1 Skill Point, toughness 60. At E4 also
 *   -12% Ice RES on the target for 2 turns.
 * - Ultimate (Zone Suppression): costs 110, +5 energy. 100% ATK (108% at E5) to all enemies, toughness 60 each, and
 *   Exposed (DEF -40%, -42% at E5) on all enemies for 2 turns.
 * - Talent (Data Collecting): if the enemy is debuffed after her attack, +10 energy (11 at E5), once per attack.
 * - Trace Bash: +20% DMG to debuffed enemies. Trace The Secret Strategy: all allies +10% Effect Hit Rate while she is on
 *   the field (not once she is downed). Trace Wipe Out: see NOT MODELLED.
 * - E6: after her attack, a debuffed enemy takes Ice Additional DMG of 40% ATK.
 * - Technique: with techniques on, DEF -20% on every enemy for 2 turns from the start of the battle. Fribbels has no
 *   switch for it, so it is an injected `DEF_PEN` while the debuff lasts, added to the other DEF reductions as Fribbels
 *   adds its own (one DEF_PEN sum).
 *
 * How it maps to Fribbels: `ultDefPenDebuff` and `e4SkillResShred` are read per enemy from her debuffs, for her own
 * damage and her teammates'. `enemyDebuffed` is one switch for both Bash and E6, read from the enemy's debuffs from any
 * source. E6 is Fribbels' hit 1 of BASIC, SKILL and ULT, dealt as its own Additional DMG call after the attack, so it sees
 * every debuff the attack left (the light cone's included). With Bash locked the switch stays on (E6 needs it) and the
 * 20% is taken back with an injected DMG bonus.
 *
 * Order inside an action: her own debuff (Exposed, E4's Ice RES) lands first and the damage is priced with it; then the
 * attack (equipment debuffs land per hit); then E6; then the Talent looks for a debuff.
 * IN-GAME CHECK: whether the Ultimate's own damage already gets Exposed (read as yes: Fribbels prices it so).
 * IN-GAME CHECK: whether the Skill's E4 Ice RES reduction is on for the Skill's own hit (read as yes: "When using Skill").
 * IN-GAME CHECK: whether the Talent's energy is scaled by Energy Regeneration Rate (read as yes, as for other kits).
 * IN-GAME CHECK: whether the Technique's DEF reduction counts as inflicting a debuff for Acheron's talent (read as no:
 * it lands before the battle, outside any ability use in combat, like Welt's technique Imprison).
 *
 * NOT MODELLED:
 * - The Skill's buff removal. Enemies in NouSR carry no buffs, so nothing is ever removed: Wipe Out (+20% DMG on the
 *   next attack) and E2 (+10% SPD for 2 turns) never happen. Fribbels' `skillRemovedBuff` is always off.
 * - E1 (energy when an enemy is defeated): enemies are never defeated (S6).
 * - The Technique's own hit (80% ATK on a random enemy, 60 toughness): technique damage and its toughness stay out, so it
 *   also triggers no light cone, Talent or E6.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 60

const DEBUFF_TURNS = 2
const BASH_DMG = 0.2
const TECHNIQUE_DEF = 0.2
const E6_ADDITIONAL = 0.4
/** The kernel hit that is E6's Additional DMG (hit 0 is the ability itself). */
const E6_HIT = 1

/** Ability multiples and values by eidolon. E3 raises the Skill and Basic ATK; E5 the Ultimate and Talent. */
export function pelaScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 2.31 : 2.1,
    ult: eidolon >= 5 ? 1.08 : 1.0,
    ultDefShred: eidolon >= 5 ? 0.42 : 0.4,
    talentEnergy: eidolon >= 5 ? 11 : 10,
  }
}

export const Pela: Kit = {
  characterId: '1106',
  path: 'Nihility',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a). Wipe Out (B3) has no effect here either way.
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = pelaScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '110601', 0),
      skill: base.skill * lv.ratio('skill', '110602', 0),
      ult: base.ult * lv.ratio('ult', '110603', 3),
      talentEnergy: base.talentEnergy * lv.ratio('talent', '110604', 0),
    }
    const ultDefDelta = lv.delta('ult', '110603', 1)

    const id = {
      exposed: `pela.exposed:${me}`,
      iceRes: `pela.e4_ice_res:${me}`,
      technique: `pela.technique_def:${me}`,
    }

    const has = (enemy: UnitId, modifier: string) => certain(battle.presence(enemy, modifier))
    const debuffed = (enemy: UnitId) => certain(battle.debuffChance(enemy))
    const onField = () => !battle.party.get(me).downed

    const inflict = (enemy: UnitId, modifier: string) =>
      battle.applyDebuff({ id: modifier, target: enemy, source: me, duration: { turns: DEBUFF_TURNS, tick: 'turnEnd' } })

    const teamEhr = () => lv.major(2) && onField()

    /** The DEF reductions Fribbels' switches do not cover: the level correction and the Technique. */
    const teamBuffs = (enemy: UnitId): InjectedBuff[] => [
      ...(has(enemy, id.exposed) ? levelBuff('DEF_PEN', ultDefDelta, 'team', 'Pela Ultimate DEF') : []),
      ...(has(enemy, id.technique) ? [{ stat: 'DEF_PEN' as const, value: TECHNIQUE_DEF, target: 'team' as const, label: "Pela's Technique" }] : []),
    ]

    /** E6, then the Talent: what follows an attack on `targets`. */
    const afterAttack = (ability: 'BASIC' | 'SKILL' | 'ULT', targets: readonly UnitId[]) => {
      if (e >= 6) {
        const parts: HitPart[] = targets
          .filter((enemy) => battle.debuffChance(enemy) > 0)
          .map((enemy) => ({
            shape: 'single',
            target: enemy,
            scaling: E6_ADDITIONAL,
            hit: E6_HIT,
            additional: true,
            worldWeight: () => (debuffed(enemy) ? 1 : 0),
          }))
        if (parts.length > 0) battle.attack({ attacker: me, ability, parts })
      }
      // "If the enemy is debuffed after Pela's attack": any enemy she attacked, once. Expected value over uncertain debuffs.
      let none = 1
      for (const enemy of targets) none *= 1 - battle.debuffChance(enemy)
      if (none < 1) battle.party.gainEnergy(me, s.talentEnergy * (1 - none))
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
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
              afterAttack('BASIC', [target])
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              const target = battle.primary
              if (e >= 4) inflict(target, id.iceRes)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: s.skill, target, hit: 0, toughness: TOUGHNESS_SKILL }] })
              afterAttack('SKILL', [target])
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              battle.party.gainEnergy(me, ULT_ENERGY)
              const enemies = battle.enemies.ids
              for (const enemy of enemies) inflict(enemy, id.exposed)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              afterAttack('ULT', enemies)
            }),
        },
      },

      quantities: {
        /** Debuffs on the primary target, from any source. */
        target_debuffs: () => battle.debuffCount(battle.primary),
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          teamEhrBuff: teamEhr(),
          enemyDebuffed: debuffed(enemy),
          skillRemovedBuff: false,
          ultDefPenDebuff: has(enemy, id.exposed),
          e4SkillResShred: has(enemy, id.iceRes),
        },
        injectedBuffs: [
          ...teamBuffs(enemy),
          ...(!lv.major(1) && debuffed(enemy)
            ? [{ stat: 'DMG_PERCENT' as const, value: -BASH_DMG, target: 'self' as const, label: 'Pela without Bash' }]
            : []),
        ],
      }),

      teammateState: (_attacker, enemy) => ({
        characterConditionals: {
          teamEhrBuff: teamEhr(),
          ultDefPenDebuff: has(enemy, id.exposed),
          e4SkillResShred: has(enemy, id.iceRes),
        },
        injectedBuffs: teamBuffs(enemy),
      }),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        for (const enemy of battle.enemies.ids) inflict(enemy, id.technique)
      },
    }
  },
}
