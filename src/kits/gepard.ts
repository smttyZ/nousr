import { FROZEN } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { EXTRA_ABILITY, type ExtraHit } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Gepard (1104), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1104`), his ability script
 * (`ability-script.mjs 1104`, Avatar_Gepard_00_Ability.json) and Fribbels'
 * vendor/hsr-optimizer/src/lib/conditionals/character/1100/Gepard.ts. Preservation, Ice, 100 energy.
 * Values are Lv10 / Lv6 (and the eidolon level in brackets).
 *
 * - Basic ATK: 100% of ATK (110% from E5), +20 energy, +1 Skill Point, toughness 30 in 2 equal hits (script).
 * - Skill (Daunting Smite): 200% (220% from E5), +30 energy, -1 Skill Point, toughness 60 in hits of 15% / 35% / 50%, then a
 *   65% base chance to Freeze for 1 turn (debuffs always land, so it freezes; E1's +35% base chance changes nothing). Frozen: the
 *   enemy does not act, and at the start of its turn takes Ice Additional DMG of 60% (66%) of ATK.
 * - Ultimate (Enduring Bulwark): costs 100, +5 energy, a shield of 45% DEF + 600 (48% + 667.5 from E3) on all allies for 3 turns.
 *   It replaces his earlier shield (script: Stacking "Replace"); the Technique's shield is the same effect.
 * - Talent (Unyielding Will): once per battle, a killing blow restores him to 50% (55%) of Max HP instead of knocking him down.
 * - B1: aggro +300% (the data's parameter; the text gives no number). B2: when the Talent triggers, energy is restored to 100%.
 *   B3 (Grit): ATK +35% of DEF, Fribbels' conversion.
 * - E2: after an enemy Frozen by his Skill unfreezes, SPD -20% for 1 turn. E4: allies' Effect RES +20% (Fribbels). E6: when
 *   the Talent triggers he acts immediately (100% action advance) and restores a further 50% of Max HP.
 * - Technique: at the start of battle all allies get a shield of 24% DEF + 150 for 2 turns.
 *
 * Expected value (DESIGN.md): the enemy's attacks are spread over the allies, so "a killing blow" is the moment his expected HP
 * reaches 0: the documented approximation for thresholds on expected values.
 *
 * Where Fribbels differs: B3 is applied continuously; the script and text refresh it at the start of each turn. Fribbels is
 * followed (the two differ only if his DEF changes in the middle of a turn). Fribbels has no hit for the Frozen DMG: it is the
 * text's Additional DMG, priced as an extra hit.
 *
 * IN-GAME CHECK: the Ultimate's 3 turns, cast on his own turn: does that turn count (script: LifeStepImmediately)? Read as no.
 * IN-GAME CHECK: whether the Frozen DMG is dealt when Gepard is knocked down. Read as no (as Misha).
 *
 * NOT MODELLED:
 * - The Talent's Effect RES traces and E4 change no damage and allies are never crowd controlled.
 * - Freeze against an enemy with Control RES (game: the chance is lowered, not zero).
 * - Shield Effect bonuses on him (Self-Enshrouded Recluse and the like), which the kernel's stats do not carry.
 * - B3 locked (below max levels): `levelsModelled` leaves it out, so such a member is reported.
 * - The Technique's overworld attack.
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const BASIC_HITS = [0.5, 0.5]
const SKILL_HITS = [0.15, 0.35, 0.5]

const SHIELD_TURNS = 3
const TECHNIQUE_DEF_SHARE = 0.24
const TECHNIQUE_FLAT = 150
const TECHNIQUE_TURNS = 2
const INTEGRITY_AGGRO = 3
const E2_SPD_DOWN = 0.2
const E2_TURNS = 1
const E6_EXTRA_RESTORE = 0.5

const EPS = 1e-9

export const SHIELD_KEY = 'gepard.bulwark'
export const SHIELD_MODIFIER = 'gepard.bulwark'
export const E2_SLOW = 'gepard.e2_slow'

const FROZEN_HIT: ExtraHit = { id: 'gepard.frozen', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

export function gepardScalings(eidolon: number) {
  const ultUp = eidolon >= 3
  const skillUp = eidolon >= 5
  return {
    basic: skillUp ? 1.1 : 1.0,
    skill: skillUp ? 2.2 : 2.0,
    frozen: skillUp ? 0.66 : 0.6,
    ultShield: ultUp ? { defShare: 0.48, flat: 667.5 } : { defShare: 0.45, flat: 600 },
    talentRestore: ultUp ? 0.55 : 0.5,
  }
}

export const Gepard: Kit = {
  characterId: '1104',
  path: 'Preservation',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = gepardScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '110401', 0),
      skill: max.skill * lv.ratio('skill', '110402', 0),
      frozen: max.frozen * lv.ratio('skill', '110402', 3),
      ultShield: {
        defShare: max.ultShield.defShare * lv.ratio('ult', '110403', 0),
        flat: max.ultShield.flat * lv.ratio('ult', '110403', 2),
      },
      talentRestore: max.talentRestore * lv.ratio('talent', '110404', 0),
    }
    const slow = `${E2_SLOW}:${me}`
    const talent = `gepard.talent:${me}`

    let talentUsed = false
    /** Enemies his Skill has Frozen, until the Freeze ends. */
    const frozen = new Set<UnitId>()

    const downed = () => party.get(me).downed
    if (lv.major(1)) party.setAggroModifier(me, 'gepard.integrity', INTEGRITY_AGGRO)

    // ---------------------------------------------------------------- shields

    const def = () => battle.combatStats(me).DEF

    /** Every ally a shield reaches: the characters and the memosprites on the field, standing. */
    const allies = (): UnitId[] =>
      battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter((id) => party.has(id) && !party.get(id).downed)

    const shieldAll = (amount: number, turns: number) => {
      for (const ally of allies()) {
        // Removed first so that every application is announced (`shieldGranted`), a smaller one too.
        party.setShield(ally, SHIELD_KEY, undefined)
        party.setShield(ally, SHIELD_KEY, amount, me)
        modifiers.apply({ id: SHIELD_MODIFIER, target: ally, source: me, duration: { turns, tick: 'turnEnd' } })
      }
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === SHIELD_MODIFIER && party.has(modifier.target)) party.setShield(modifier.target, SHIELD_KEY, undefined)
    })

    // ---------------------------------------------------------------- Talent

    party.addKnockdownGuard(talent, ({ unit, cause }) => {
      if (unit !== me || talentUsed || cause !== 'damage') return undefined
      talentUsed = true
      const share = s.talentRestore + (e >= 6 ? E6_EXTRA_RESTORE : 0)
      return Math.min(1, share) * party.get(me).maxHp
    })
    timeline.bus.on('knockdownPrevented', ({ unit, by }) => {
      if (unit !== me || by !== talent) return
      if (lv.major(2)) party.setEnergy(me, MAX_ENERGY)
      if (e >= 6) timeline.advance(me, 1)
    })

    // ---------------------------------------------------------------- Freeze

    timeline.bus.on('turnStart', ({ unit }) => {
      if (!frozen.has(unit) || !modifiers.has(unit, FROZEN) || downed()) return
      battle.attack({
        attacker: me,
        ability: EXTRA_ABILITY,
        parts: [{ shape: 'single', target: unit, scaling: s.frozen, hit: battle.extraHitIndex(me, FROZEN_HIT.id, unit), additional: true }],
      })
    })
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id !== FROZEN || !frozen.delete(modifier.target)) return
      if (e >= 2) {
        battle.applyDebuff({ id: slow, target: modifier.target, source: me, spdPct: -E2_SPD_DOWN, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
      }
    })

    const freeze = (enemy: UnitId) => {
      if (battle.enemies.profile.controlRes > 0) return
      battle.applyDebuff({ id: FROZEN, target: enemy, source: me, duration: { turns: 1, tick: 'turnEnd' } })
      battle.enemies.freeze(enemy)
      frozen.add(enemy)
    }

    const e4 = () => ({ e4TeamResBuff: e >= 4 && !downed() })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_HITS }],
              })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 - EPS,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              const target = battle.primary
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{ shape: 'single', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL, toughnessHits: SKILL_HITS }],
              })
              freeze(target)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              shieldAll(s.ultShield.defShare * def() + s.ultShield.flat, SHIELD_TURNS)
            }),
        },
      },

      quantities: {
        /** 1 once the Talent has been used. */
        talent_used: () => (talentUsed ? 1 : 0),
        /** The shield he holds from this kit. */
        bulwark: () => (party.has(me) ? party.shieldOf(me, SHIELD_KEY) : 0),
      },

      attackerState: () => ({ characterConditionals: e4(), extraHits: [FROZEN_HIT] }),
      teammateState: () => ({ characterConditionals: e4() }),

      onBattleStart: ({ techniques }) => {
        if (techniques) shieldAll(TECHNIQUE_DEF_SHARE * def() + TECHNIQUE_FLAT, TECHNIQUE_TURNS)
      },
    }
  },
}
