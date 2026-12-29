import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import { attackedChance } from '../equipment/attackedChance'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Lynx (1110), Abundance, Quantum, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1110`) and her ability script
 * (`ability-script.mjs 1110`). Fribbels (`Lynx.ts`) prices her hit, her heals and the "Survival Response" buffs. Ability levels are
 * the eidolon's (E3: Skill and Basic ATK up; E5: Ultimate and Talent up).
 *
 * - Basic ATK: 50% (55%) Max HP, one enemy, toughness 30, +20 energy, +1 Skill Point.
 * - Skill: -1 SP, +30 energy. "Survival Response" on one ally for 2 turns (turn end): Max HP +7.5% of Lynx's Max HP + 200
 *   (8% + 222.5), read from her Max HP when cast; a Destruction or Preservation target draws much more aggro (+500%, the script's
 *   parameter). Then heals 12% Max HP + 320 (12.8% + 356) and gives the continuous heal.
 * - Ultimate (100, then +5): heals all for 13.5% + 360 (14.4% + 400.5) and gives all of them the continuous heal.
 * - Continuous heal (Talent): 2 turns (B3: 3), heals at the start of the holder's turns: 3.6% + 96 (3.84% + 106.8), plus 4.5% + 120
 *   (4.8% + 133.5) under Survival Response. A new one replaces the old.
 * - B1: when a holder of Survival Response is attacked, Lynx regains 2 energy, at the chance it was attacked. B3: see above.
 * - E1: heals on an ally at 50% HP or less have Outgoing Healing +20%, the continuous heal too. E4: the Skill also gives its target
 *   ATK +3% of Lynx's Max HP for 1 turn (Fribbels has it on as long as Survival Response; the kit takes it away again after the
 *   turn). E6: Survival Response's Max HP +6% of Lynx's Max HP more and Effect RES +30% (Fribbels).
 * - Technique: the continuous heal on all allies at the start of battle.
 *
 * Fribbels: the buff on a teammate is priced from `teammateHPValue`, her Max HP when cast (slider up to 10,000; above that the rest
 * is injected). On herself Fribbels converts her own live stats (not the value at cast); the kit injects only the level difference
 * (divided by 1 + the share, since the conversion takes the injected HP in too) and cancels E4 there.
 *
 * IN-GAME CHECK:
 * - Whether the Max HP gain raises current HP too. Read as no (as Hyacine's After Rain).
 * - The durations of Survival Response and E4's ATK: the script names no countdown moment; read as the holder's turn end.
 * - Survival Response on a memosprite: its Max HP rises; no ATK or Effect RES (its damage is priced as its owner's).
 *
 * NOT MODELLED: dispelling debuffs, E2's debuff resistance and B2's crowd-control resistance (allies carry no debuffs), the
 * Technique's attack, E1 on a heal of hers that this kit does not make (a light cone's).
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

const RESPONSE_TURNS = 2
const HOT_TURNS = 2
const B3_TURNS = 1
const B1_ENERGY = 2
const AGGRO_UP = 5
const E1_HP = 0.5
const E1_BOOST = 0.2
const E4_SHARE = 0.03
const E4_TURNS = 1
const E6_HP = 0.06
const SLIDER_MAX = 10_000

const TOUGHNESS_BASIC = 30
const EPSILON = 1e-9

export const RESPONSE = 'lynx.survival_response'
export const HOT = 'lynx.continuous_heal'
export const E4_ATK = 'lynx.e4_atk'
const AGGRO_KEY = 'lynx.survival_response'

/** Ability numbers by eidolon (in-game Lv6/7 and Lv10/12 lines). */
export function lynxScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 0.55 : 0.5,
    buff: e3 ? { pct: 0.08, flat: 222.5 } : { pct: 0.075, flat: 200 },
    extraHot: e5 ? { pct: 0.048, flat: 133.5 } : { pct: 0.045, flat: 120 },
  }
}

type HealAbility = 'SKILL_HEAL' | 'ULT_HEAL' | 'TALENT_HEAL'
const HEAL_ROWS = {
  SKILL_HEAL: { key: 'skill', skill: '111002', share: 3, flat: 4 },
  ULT_HEAL: { key: 'ult', skill: '111003', share: 1, flat: 2 },
  TALENT_HEAL: { key: 'talent', skill: '111004', share: 1, flat: 2 },
} as const

export const Lynx: Kit = {
  characterId: '1110',
  path: 'Abundance',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = lynxScalings(e)
    const s = { basic: base.basic * lv.ratio('basic', '111001', 0) }
    const buff = lv.table
      ? { pct: lv.value('skill', '111002', 0), flat: lv.value('skill', '111002', 1) }
      : base.buff
    /** The member's level's buff minus the maximum level's, which is the one Fribbels applies (K15a). */
    const buffDelta = { pct: lv.delta('skill', '111002', 0), flat: lv.delta('skill', '111002', 1) }
    const extraHot = lv.table
      ? { pct: lv.value('talent', '111004', 3), flat: lv.value('talent', '111004', 4) }
      : base.extraHot
    const hotTurns = HOT_TURNS + (lv.major(3) ? B3_TURNS : 0)

    /** Per holder of Survival Response: Lynx's Max HP when it was cast. */
    const castHp = new Map<UnitId, number>()
    /** Max HP added to each holder so far. */
    const applied = new Map<UnitId, number>()
    let suppress = false

    const standing = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    const allies = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter(standing)
    const responds = (unit: UnitId) => modifiers.has(unit, RESPONSE)

    // ---------------------------------------------------------------- Survival Response

    const gain = (unit: UnitId): number => {
      const hp = castHp.get(unit) ?? 0
      return (buff.pct + (e >= 6 ? E6_HP : 0)) * hp + buff.flat
    }
    const syncHp = (unit: UnitId) => {
      if (!party.has(unit)) return
      let target = 0
      if (responds(unit) && standing(unit)) {
        if (battle.isCharacter(unit)) {
          const withBuff = battle.combatStats(unit).HP
          suppress = true
          try {
            target = withBuff - battle.combatStats(unit).HP
          } finally {
            suppress = false
          }
        } else target = gain(unit)
      }
      const before = applied.get(unit) ?? 0
      if (Math.abs(before - target) < EPSILON) return
      party.setStats(unit, { maxHp: party.get(unit).maxHp - before + target })
      applied.set(unit, target)
    }
    timeline.bus.on('modifierRemoved', ({ modifier, reason }) => {
      if (modifier.source !== me) return
      const unit = modifier.target
      if (modifier.id === E4_ATK) return
      if (modifier.id !== RESPONSE) return
      if (reason === 'unitRemoved' || !party.has(unit)) {
        applied.delete(unit)
        castHp.delete(unit)
        return
      }
      party.setAggroModifier(unit, AGGRO_KEY, undefined)
      syncHp(unit)
      castHp.delete(unit)
    })

    if (lv.major(1)) {
      timeline.bus.on('allyHit', (hit) => {
        if (responds(hit.unit) && standing(me)) party.gainEnergy(me, B1_ENERGY * attackedChance(battle, hit))
      })
    }

    // ---------------------------------------------------------------- heals

    /** E1's factor on a heal of this target now. */
    const lowBoost = (unit: UnitId): number => {
      const c = party.get(unit)
      if (e < 1 || c.hp > E1_HP * c.maxHp + EPSILON) return 1
      const ohb = battle.combatStats(me).OHB
      return (1 + ohb + E1_BOOST) / (1 + ohb)
    }
    /** The kernel's heal (maximum level, Outgoing Healing in it) scaled by the member's level's formula. */
    const healOf = (ability: HealAbility): number => {
      const amount = battle.healAmount(me, ability)
      const row = HEAL_ROWS[ability]
      if (!lv.below(row.key)) return amount
      const hp = battle.combatStats(me).HP
      const at = (level: number) => lv.value(row.key, row.skill, row.share, level) * hp + lv.value(row.key, row.skill, row.flat, level)
      return (amount * at(lv.level(row.key))) / at(lv.max(row.key))
    }
    const giveHot = (unit: UnitId) => modifiers.apply({ id: HOT, target: unit, source: me, duration: { turns: hotTurns, tick: 'turnStart' } })
    // The heal comes first; the timeline counts the duration down right after this event.
    timeline.bus.on('turnStart', (turn) => {
      const unit = turn.unit
      if (turn.extra || !modifiers.has(unit, HOT) || modifiers.get(unit, HOT)!.source !== me || !standing(unit)) return
      let amount = healOf('TALENT_HEAL')
      if (responds(unit)) {
        const stats = battle.combatStats(me)
        amount += (extraHot.pct * stats.HP + extraHot.flat) * (1 + stats.OHB)
      }
      party.heal(unit, amount * lowBoost(unit), me)
    })

    // ---------------------------------------------------------------- the kernel

    /** The holder's state for the kernel. `onSelf`: Lynx's own attacks, where Fribbels converts her own stats. */
    const kernelState = (unit: UnitId, target: 'self' | 'team') => {
      const on = responds(unit) && !suppress
      const hp = castHp.get(unit) ?? 0
      const onSelf = unit === me
      const buffs: InjectedBuff[] = []
      if (on) {
        const level = buffDelta.pct * hp + buffDelta.flat
        const over = onSelf ? 0 : Math.max(0, hp - SLIDER_MAX)
        const share = base.buff.pct + (e >= 6 ? E6_HP : 0)
        // On herself Fribbels converts the injected HP as well (share of it on top), so the level difference is divided back out.
        const extra = onSelf ? level / (1 + share) : level + over * share
        if (Math.abs(extra) > EPSILON) buffs.push({ stat: 'HP', value: extra, target, label: 'Lynx Survival Response' })
        const atkShare = E4_SHARE * (onSelf ? hp : Math.min(hp, SLIDER_MAX))
        if (e >= 4 && !modifiers.has(unit, E4_ATK)) buffs.push({ stat: 'ATK', value: -atkShare, target, label: 'Lynx E4 over' })
        else if (e >= 4 && over > 0) buffs.push({ stat: 'ATK', value: E4_SHARE * over, target, label: 'Lynx E4' })
      }
      return {
        characterConditionals: { skillBuff: on, ...(!onSelf && { teammateHPValue: Math.min(hp, SLIDER_MAX) }) },
        ...(buffs.length > 0 && { injectedBuffs: buffs }),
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
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            if (target === undefined || !standing(target)) throw new PolicyError(`Lynx ${me}: her Skill is on one ally, so the rule needs a standing "target"`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              castHp.set(target, battle.combatStats(me).HP)
              if (e >= 4) modifiers.apply({ id: E4_ATK, target, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
              modifiers.apply({ id: RESPONSE, target, source: me, duration: { turns: RESPONSE_TURNS, tick: 'turnEnd' } })
              syncHp(target)
              if (battle.isCharacter(target)) {
                const path = battle.member(target).kit.path
                if (path === 'Destruction' || path === 'Preservation') party.setAggroModifier(target, AGGRO_KEY, AGGRO_UP)
              }
              party.heal(target, healOf('SKILL_HEAL') * lowBoost(target), me)
              giveHot(target)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, Math.max(0, party.get(me).energy - MAX_ENERGY))
              const amount = healOf('ULT_HEAL')
              for (const unit of allies()) party.heal(unit, amount * lowBoost(unit), me)
              for (const unit of allies()) giveHot(unit)
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {},

      attackerState: () => kernelState(me, 'self'),
      teammateState: (attacker: Member) => kernelState(attacker.key, 'team'),

      onBattleStart: ({ techniques }) => {
        if (techniques) for (const unit of allies()) giveHot(unit)
      },
    }
  },
}
