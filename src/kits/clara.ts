import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { allyHitChance } from '../equipment/allyHitChance'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Clara (1107), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1107`). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1100/Clara.ts. Ability script: `ability-script.mjs 1107`.
 * Values are the maximum level at E0 (E3 / E5 in brackets).
 *
 * Basic: 100% (110%), +20 energy, +1 SP, toughness 30.
 * Skill (-1 SP, +30): 120% (132%) to every enemy, toughness 30 each, and again (no extra toughness) on each enemy with a
 *   Mark of Counter; then the Marks are removed (E1: kept). Fribbels' `talentEnemyMarked` doubles the hit; it is off and the
 *   kit states the extra multiple itself.
 * Ultimate (110, +5): for 2 turns DMG taken -25% (27%) more and aggro +500% (ability parameter 5); Svarog's next 2 (E6: 3)
 *   Counters are Enhanced. E2: ATK +30% for 2 turns. The script counts these 2 turns from the turn it is used in
 *   (LifeStepImmediately). Enhanced Counters have no time limit (the modifier only counts uses); a new Ultimate resets them.
 * Talent: -10% DMG taken. An enemy that attacks Clara is Marked and Countered (160% (176%), +5 energy, toughness 30), a
 *   Follow-Up ATK. Enhanced: ANY ally attacked is Countered, +160% (172.8%) on the multiple, the enemies adjacent to the
 *   attacker take 50% of that (toughness 30). One Counter per enemy attack.
 * B3 Revenge: Counters +30% DMG (Fribbels applies it always; locked, it is taken back). B1 and B2 are dispel and CC resistance.
 * E4: after Clara is hit, DMG taken -30% until the start of her next turn.
 * E6: after another ally is attacked, 50% chance of a Counter on the attacker, with a Mark.
 * Technique: attacks at battle start (toughness 60, no damage stated), aggro +500% for 2 turns.
 *
 * BEING ATTACKED IS A CHANCE. A plain Counter for an attack that hits Clara with chance p deals p x its damage and
 * toughness, gives p x the energy, and marks the attacker with chance p (p x the Skill's extra hit). With Enhanced Counters
 * left, every enemy attack is on an ally, so the Counter is certain and one use goes, whoever was hit. E6 adds 50% of each
 * other ally's hit chance: added for single-target attacks (only one ally is hit), combined as independent otherwise, and a
 * Counter action is launched for each increase.
 *
 * Where the sources differ: the script adds E6's Mark on every attack on another ally, and rolls the 50% only for the Counter;
 * the text says "a 50% fixed chance to trigger a Counter on the attacker and mark them". The text is followed.
 *
 * IN-GAME CHECK: E6 Mark: does it need the 50% Counter?
 * IN-GAME CHECK: does a Counter launched with no Enhanced use left, against another ally, ever happen at E0? Read as no.
 * IN-GAME CHECK: does the Technique's attack deal damage? Read as none (the text states no multiple).
 *
 * NOT MODELLED: B1's dispel and B2's Crowd Control resistance; Crowd Control cancelling a Counter. A Counter with chance
 * below 1 is still one whole action to listeners that count actions rather than hits.
 */

const ENERGY = { basic: 20, skill: 30, ult: 5, counter: 5 } as const
const ULT_COST = 110
const AGGRO = 5
const WARRIOR_TURNS = 2
const TECHNIQUE_TURNS = 2
const ENHANCED_COUNTERS = 2
const TALENT_REDUCTION = 0.1
const E4_REDUCTION = 0.3
const E6_CHANCE = 0.5
const ADJACENT_SHARE = 0.5
const REVENGE = 0.3
const EPSILON = 1e-9
const TOUGHNESS = { basic: 30, skill: 30, counter: 30, adjacent: 30, technique: 60 } as const

export function claraScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 1.32 : 1.2,
    counter: eidolon >= 5 ? 1.76 : 1.6,
    enhancedBonus: eidolon >= 5 ? 1.728 : 1.6,
    ultReduction: eidolon >= 5 ? 0.27 : 0.25,
  }
}

export const claraModifierIds = (owner: string) => ({
  warrior: `clara.warrior:${owner}`,
  e2: `clara.e2_atk:${owner}`,
  technique: `clara.technique:${owner}`,
})

export const Clara: Kit = {
  characterId: '1107',
  path: 'Destruction',
  element: 'Physical',
  maxEnergy: ULT_COST,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = claraScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '110701', 0),
      skill: base.skill * lv.ratio('skill', '110702', 0),
      counter: base.counter * lv.ratio('talent', '110704', 1),
      enhancedBonus: base.enhancedBonus * lv.ratio('ult', '110703', 1),
      ultReduction: base.ultReduction * lv.ratio('ult', '110703', 3),
    }
    const ids = claraModifierIds(me)
    const has = (id: string) => timeline.modifiers.has(me, id)

    /** Enhanced Counters left. */
    let enhanced = 0
    /** Per enemy, how likely it has a Mark of Counter. */
    const marks = new Map<UnitId, number>()
    /** The chance of a plain Counter so far in the attack being resolved. */
    let attackChance = 0
    let enhancedUsed = false
    /** E4: how likely she was hit since her last turn started. */
    let hitSinceTurn = 0

    party.setDamageReduction(me, 'clara.talent', TALENT_REDUCTION)

    const counter = (attacker: UnitId, share: number, isEnhanced: boolean) => {
      battle.performAction(me, isEnhanced ? 'enhanced_counter' : 'counter', 'followUp', () => {
        const scaling = (s.counter + (isEnhanced ? s.enhancedBonus : 0)) * share
        const random = share < 1 - EPSILON ? { random: { hits: 1, chance: share } } : {}
        const part: HitPart = isEnhanced
          ? { shape: 'blast', target: attacker, scaling, adjacent: scaling * ADJACENT_SHARE, hit: 0, toughness: TOUGHNESS.counter * share, adjacentToughness: TOUGHNESS.adjacent * share, ...random }
          : { shape: 'single', target: attacker, scaling, hit: 0, toughness: TOUGHNESS.counter * share, ...random }
        battle.attack({ attacker: me, ability: 'FUA', parts: [part] })
        party.gainEnergy(me, ENERGY.counter * share)
      })
    }

    timeline.bus.on('enemyAttack', () => {
      attackChance = 0
      enhancedUsed = false
    })
    timeline.bus.on('allyHit', (hit) => {
      if (party.get(me).downed) return
      const p = allyHitChance(battle, hit)
      if (!(p > 0)) return
      const mine = hit.unit === me
      if (mine && e >= 4) {
        hitSinceTurn = 1 - (1 - hitSinceTurn) * (1 - p)
        party.setDamageReduction(me, 'clara.e4', E4_REDUCTION * hitSinceTurn)
      }
      // The chance that this attack Marks and Counters: she was hit, or (E6) another ally was and the roll came up.
      const own = mine ? p : e >= 6 ? E6_CHANCE * p : 0
      const before = attackChance
      const single = battle.enemies.profile.attacks.find((a) => a.id === hit.attack)?.target === 'single'
      attackChance = single ? Math.min(1, before + own) : 1 - (1 - before) * (1 - own)
      const gained = attackChance - before
      if (gained > EPSILON) marks.set(hit.enemy, 1 - (1 - (marks.get(hit.enemy) ?? 0)) * (1 - gained / (1 - before)))
      if (enhanced > 0 && !enhancedUsed) {
        enhanced -= 1
        enhancedUsed = true
        counter(hit.enemy, 1, true)
        return
      }
      if (!enhancedUsed && gained > EPSILON) counter(hit.enemy, gained, false)
    })
    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me || e < 4) return
      hitSinceTurn = 0
      party.setDamageReduction(me, 'clara.e4', undefined)
    })
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === ids.warrior) {
        party.setAggroModifier(me, ids.warrior, undefined)
        party.setDamageReduction(me, ids.warrior, undefined)
      }
      if (modifier.id === ids.technique) party.setAggroModifier(me, ids.technique, undefined)
    })

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS.basic }] })
        party.gainEnergy(me, ENERGY.basic)
      })

    const skill = () =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        const parts: HitPart[] = [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS.skill }]
        for (const [enemy, chance] of marks) parts.push({ shape: 'single', target: enemy, scaling: s.skill * chance, hit: 0 })
        battle.attack({ attacker: me, ability: 'SKILL', parts })
        if (e < 1) marks.clear()
        party.gainEnergy(me, ENERGY.skill)
      })

    const ultimate = () => {
      party.setEnergy(me, party.get(me).energy - ULT_COST)
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        const duration = { turns: WARRIOR_TURNS, tick: 'turnEnd' as const, countApplicationTurn: true }
        timeline.modifiers.apply({ id: ids.warrior, target: me, source: me, duration })
        party.setAggroModifier(me, ids.warrior, AGGRO)
        party.setDamageReduction(me, ids.warrior, s.ultReduction)
        if (e >= 2) timeline.modifiers.apply({ id: ids.e2, target: me, source: me, duration })
        enhanced = ENHANCED_COUNTERS + (e >= 6 ? 1 : 0)
        party.gainEnergy(me, ENERGY.ult)
      })
    }

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: { kind: 'skill', canUse: () => battle.skillPoints >= 1, use: skill },
        ultimate: { kind: 'ultimate', canUse: () => !party.get(me).downed && party.get(me).energy >= ULT_COST - EPSILON, use: ultimate },
      },

      quantities: {
        enhanced_counters: () => enhanced,
        marks: () => [...marks.values()].reduce((a, b) => a + b, 0),
      },

      attackerState: () => ({
        characterConditionals: {
          ultBuff: has(ids.warrior),
          talentEnemyMarked: false,
          e2UltAtkBuff: has(ids.e2),
          e4DmgReductionBuff: true,
        },
        injectedBuffs: lv.major(3) ? [] : [{ stat: 'DMG_PERCENT' as const, value: -REVENGE, target: 'self' as const, abilityKind: 'FUA', label: 'Clara Revenge locked' }],
      }),

      teammateState: () => ({ characterConditionals: {} }),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        battle.performAction(me, 'technique', 'trigger', () => {
          battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 0, hit: 0, toughness: TOUGHNESS.technique }] })
        })
        timeline.modifiers.apply({ id: ids.technique, target: me, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
        party.setAggroModifier(me, ids.technique, AGGRO)
      },
    }
  },
}
