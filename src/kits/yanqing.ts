import { certain, FROZEN } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { attackedChance } from '../equipment/attackedChance'
import { EXTRA_ABILITY, type ExtraHit, type InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Yanqing (1209), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1209`), his ability script
 * (`ability-script.mjs 1209`, Avatar_Yanqing_00_Ability.json) and Fribbels'
 * vendor/hsr-optimizer/src/lib/conditionals/character/1200/Yanqing.ts. The Hunt, Ice, 140 energy.
 * Values are Lv10 / Lv6 (and the eidolon level in brackets).
 *
 * - Basic ATK: 100% ATK (110% from E3), +20 energy, +1 SP, toughness 30 in hits of 50% / 25% / 25% (script).
 * - Skill (-1 SP, +30): 220% (242% from E3), toughness 60 in 4 equal hits, then Soulsteel Sync for 1 turn. The script adds it
 *   after the Skill, so the Skill's own hits and energy do not have it unless an earlier Sync is still up.
 * - Ultimate (140, +5, toughness 90): CRIT Rate +60% for 1 turn and, while Soulsteel Sync is up, CRIT DMG +50% (54% from E5);
 *   then 350% (378%) on one enemy. The turn it is used in counts (script: LifeStepImmediately). With Sync up, the script applies
 *   Sync again for 1 turn counting the current one: used on his own turn after the Skill, it ends Sync with that turn (the text
 *   says nothing about Sync's duration, so the script is followed).
 * - Talent (One With the Sword), while in Soulsteel Sync: less likely to be attacked (script: aggro -60%), CRIT Rate +20% (21%),
 *   CRIT DMG +30% (33%); after he attacks, a 60% (62%) fixed chance of a Follow-Up ATK of 50% (55%) ATK, +10 energy, toughness 30
 *   in hits of 30% / 70%, with a 65% base chance to Freeze for 1 turn. A Frozen enemy takes 50% (55%) ATK Ice Additional DMG at
 *   the start of its turn. Sync ends when Yanqing takes DMG. The script rolls the Follow-Up on the Sync modifier itself, so
 *   only an attack that STARTS with Sync up can trigger it.
 * - Technique: in the next battle, DMG +30% for 2 turns against enemies with 50% HP or more.
 * - B1: after an attack, Ice Additional DMG of 30% ATK on an enemy with an Ice Weakness. B2: Effect RES +20% in Sync. B3: a CRIT
 *   Hit raises SPD by 10% for 2 turns.
 * - E1: attacking a Frozen enemy adds Ice Additional DMG of 60% ATK. E2: Energy Regeneration Rate +10% in Sync. E4: with 80% HP
 *   or more, Ice RES PEN +12%. E6: defeating an enemy extends the buffs (enemies never die here).
 *
 * Expected value (DESIGN.md): the Follow-Up is one action scaled by its chance q (damage, toughness, energy), and the enemy it
 * Freezes is Frozen with chance q. Sync is a modifier with a chance: each attack that costs him HP lowers it by the chance that
 * attack reached him. B3 comes from the chance of at least one CRIT among an attack's hits.
 *
 * Where the sources differ: Fribbels puts E1 into the main hit's multiple; the text says Additional DMG, so it is priced as an
 * extra hit (and Fribbels' `e1TargetFrozen` is off). The script writes the Ultimate's CRIT DMG into the Sync modifier that is up
 * at the time, so a later Skill could drop it; the text and Fribbels (both buffs, either order) are followed.
 *
 * IN-GAME CHECK: Ultimate without Sync, then Skill during the same 1-turn buff: is the extra CRIT DMG there? Read as yes.
 * IN-GAME CHECK: an Ultimate used after the Skill in the same turn ends Soulsteel Sync at the end of that turn (script, see above):
 *   is that so in game?
 * IN-GAME CHECK: does a Follow-Up's own Freeze count for E1 and the B1 / E1 Additional DMG of that same Follow-Up? Read as no.
 *
 * NOT MODELLED:
 * - A Frozen enemy losing its turn (the Freeze is never certain), and Freeze against an enemy with Control RES.
 * - E6 (needs an enemy to be defeated) and B2's Effect RES, which changes no damage (Fribbels adds it even when B2 is locked).
 * - The Technique's overworld attack.
 */

const MAX_ENERGY = 140
const ENERGY = { basic: 20, skill: 30, ult: 5, followUp: 10 } as const
const TOUGHNESS = { basic: 30, skill: 60, ult: 90, followUp: 30 } as const
const BASIC_HITS = [0.5, 0.25, 0.25]
const SKILL_HITS = [0.25, 0.25, 0.25, 0.25]
const FOLLOW_UP_HITS = [0.3, 0.7]
const AGGRO_DOWN = -0.6
const B1_SCALING = 0.3
const B3_SPD = 0.1
const B3_TURNS = 2
const E1_SCALING = 0.6
const E2_ERR = 0.1
const E4_HP = 0.8
const TECHNIQUE_DMG = 0.3
const TECHNIQUE_TURNS = 2
const TECHNIQUE_HP = 0.5
const EPS = 1e-9

const FROZEN_HIT: ExtraHit = { id: 'yanqing.frozen', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }
const E1_HIT: ExtraHit = { id: 'yanqing.e1', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

export function yanqingScalings(eidolon: number) {
  const basicUp = eidolon >= 3
  const ultUp = eidolon >= 5
  return {
    basic: basicUp ? 1.1 : 1.0,
    skill: basicUp ? 2.42 : 2.2,
    ult: ultUp ? 3.78 : 3.5,
    ultCr: 0.6,
    ultCd: ultUp ? 0.54 : 0.5,
    talentCr: ultUp ? 0.21 : 0.2,
    talentCd: ultUp ? 0.33 : 0.3,
    chance: ultUp ? 0.62 : 0.6,
    followUp: ultUp ? 0.55 : 0.5,
    frozen: ultUp ? 0.55 : 0.5,
  }
}

export const yanqingModifierIds = (owner: string) => ({
  sync: `yanqing.soulsteel:${owner}`,
  ult: `yanqing.ult:${owner}`,
  speed: `yanqing.speed:${owner}`,
  technique: `yanqing.technique:${owner}`,
})

export const Yanqing: Kit = {
  characterId: '1209',
  path: 'Hunt',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = yanqingScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '120901', 0),
      skill: max.skill * lv.ratio('skill', '120902', 0),
      ult: max.ult * lv.ratio('ult', '120903', 2),
      chance: max.chance * lv.ratio('talent', '120904', 2),
      followUp: max.followUp * lv.ratio('talent', '120904', 3),
      frozen: max.frozen * lv.ratio('talent', '120904', 4),
    }
    const delta = {
      talentCr: lv.delta('talent', '120904', 0),
      talentCd: lv.delta('talent', '120904', 1),
      ultCd: lv.delta('ult', '120903', 1),
    }
    const ids = yanqingModifierIds(me)

    /** Enemies Frozen by the Follow-Up, with the chance. */
    const frozen = new Map<UnitId, number>()
    let followUps = 0
    let errAdded = 0
    let lostHp = false

    const sync = () => battle.presence(me, ids.sync)
    const downed = () => party.get(me).downed
    const weakToIce = () => battle.weaknesses === 'all' || battle.weaknesses.includes('Ice')

    /** Aggro and E2's Energy Regeneration follow the chance that Sync is up. */
    const syncChanged = () => {
      const p = sync()
      party.setAggroModifier(me, ids.sync, p > EPS ? AGGRO_DOWN * p : undefined)
      const err = e >= 2 ? E2_ERR * p : 0
      if (Math.abs(err - errAdded) < EPS) return
      party.setStats(me, { energyRegen: party.get(me).energyRegen + err - errAdded })
      errAdded = err
    }

    const applySync = (chance: number, turns: number, countApplicationTurn = false) => {
      modifiers.apply({ id: ids.sync, target: me, source: me, chance, duration: { turns, tick: 'turnEnd', countApplicationTurn } })
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === ids.sync) syncChanged()
      if (modifier.id === FROZEN) frozen.delete(modifier.target)
    })

    // ---------------------------------------------------------------- Sync ends when he takes DMG

    timeline.bus.on('enemyAttack', () => { lostHp = false })
    timeline.bus.on('hpLost', ({ unit, amount, cause }) => {
      if (unit === me && cause === 'damage' && amount > 0) lostHp = true
    })
    timeline.bus.on('allyHit', (hit) => {
      if (hit.unit !== me || !lostHp) return
      lostHp = false
      const modifier = modifiers.get(me, ids.sync)
      if (modifier === undefined) return
      const chance = modifier.chance * (1 - attackedChance(battle, hit))
      const turns = modifier.turnsLeft
      const counts = modifier.duration?.countApplicationTurn ?? false
      modifiers.remove(me, ids.sync)
      if (chance > EPS && turns !== undefined) applySync(chance, turns, counts)
      syncChanged()
    })

    // ---------------------------------------------------------------- Frozen DMG

    timeline.bus.on('turnStart', ({ unit }) => {
      const chance = frozen.get(unit)
      if (chance === undefined || !modifiers.has(unit, FROZEN) || downed()) return
      battle.attack({
        attacker: me,
        ability: EXTRA_ABILITY,
        parts: [{ shape: 'single', target: unit, scaling: s.frozen * chance, hit: battle.extraHitIndex(me, FROZEN_HIT.id, unit), additional: true }],
      })
    })

    // ---------------------------------------------------------------- what follows an attack

    /**
     * One of his attacks, with its Additional DMG (B1, E1) and B3's SPD roll. `share` is the chance the attack happens at all.
     */
    const strike = (ability: 'BASIC' | 'SKILL' | 'ULT' | 'FUA', part: Extract<HitPart, { shape: 'single' }>, share: number) => {
      const target = part.target ?? battle.primary
      const frozenBefore = e >= 1 ? battle.presence(target, FROZEN) : 0
      const random = share < 1 - EPS ? { random: { hits: 1, chance: share } } : {}
      const b1 = lv.major(1) && weakToIce()
      const parts: HitPart[] = [part]
      if (b1) parts.push({ shape: 'single', target, scaling: B1_SCALING * share, hit: 1, additional: true, ...random })
      const cr = Math.min(1, Math.max(0, battle.combatStats(me).CR))
      battle.attack({ attacker: me, ability, parts })
      if (frozenBefore > EPS) {
        const chance = frozenBefore * share
        battle.attack({
          attacker: me,
          ability: EXTRA_ABILITY,
          parts: [{ shape: 'single', target, scaling: E1_SCALING * chance, hit: battle.extraHitIndex(me, E1_HIT.id, target), additional: true }],
        })
      }
      if (!lv.major(3)) return
      const hits = (part.toughnessHits?.length ?? 1) + (b1 ? 1 : 0)
      const crit = share * (1 - (1 - cr) ** hits * (1 - frozenBefore * cr))
      if (crit > EPS) {
        modifiers.apply({ id: ids.speed, target: me, source: me, spdPct: B3_SPD, chance: crit, duration: { turns: B3_TURNS, tick: 'turnEnd' } })
      }
    }

    const followUp = (chance: number) => {
      if (!(chance > EPS) || downed()) return
      followUps += chance
      const target = battle.primary
      battle.performAction(me, 'follow_up', 'followUp', () => {
        const random = chance < 1 - EPS ? { random: { hits: 1, chance } } : {}
        strike('FUA', {
          shape: 'single', target, scaling: s.followUp * chance, hit: 0, toughness: TOUGHNESS.followUp * chance, toughnessHits: FOLLOW_UP_HITS, ...random,
        }, chance)
        party.gainEnergy(me, ENERGY.followUp * chance)
        if (enemies.profile.controlRes > 0) return
        battle.applyDebuff({ id: FROZEN, target, source: me, chance, duration: { turns: 1, tick: 'turnEnd' } })
        frozen.set(target, 1 - (1 - (frozen.get(target) ?? 0)) * (1 - chance))
      })
    }

    const attackerState = (enemy: UnitId) => {
      const inSync = sync()
      const ulted = battle.presence(me, ids.ult)
      const injected: InjectedBuff[] = []
      if (certain(inSync)) {
        injected.push(
          ...levelBuff('CRIT_RATE', delta.talentCr, 'self', 'Yanqing Soulsteel Sync'),
          ...levelBuff('CRIT_DMG', delta.talentCd, 'self', 'Yanqing Soulsteel Sync'),
        )
        if (certain(ulted)) injected.push(...levelBuff('CRIT_DMG', delta.ultCd, 'self', 'Yanqing Ultimate'))
      }
      if (battle.presence(me, ids.technique) > 0 && (enemies.profile.hp === undefined || enemies.hp(enemy) >= TECHNIQUE_HP * enemies.maxHp(enemy))) {
        injected.push({ stat: 'DMG_PERCENT', value: TECHNIQUE_DMG, target: 'self', label: 'Yanqing Technique' })
      }
      const unit = party.has(me) ? party.get(me) : undefined
      return {
        characterConditionals: {
          ultBuffActive: certain(ulted),
          soulsteelBuffActive: certain(inSync),
          critSpdBuff: certain(battle.presence(me, ids.speed)),
          e1TargetFrozen: false,
          e4CurrentHp80: unit !== undefined && unit.hp >= E4_HP * unit.maxHp - EPS,
        },
        injectedBuffs: injected,
        extraHits: e >= 1 ? [FROZEN_HIT, E1_HIT] : [FROZEN_HIT],
      }
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => {
            const chance = sync() * s.chance
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, ENERGY.basic)
              strike('BASIC', { shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS.basic, toughnessHits: BASIC_HITS }, 1)
            })
            followUp(chance)
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 - EPS,
          use: () => {
            const chance = sync() * s.chance
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, ENERGY.skill)
              strike('SKILL', { shape: 'single', scaling: s.skill, hit: 0, toughness: TOUGHNESS.skill, toughnessHits: SKILL_HITS }, 1)
              applySync(1, 1)
              syncChanged()
            })
            followUp(chance)
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !downed() && party.get(me).energy >= MAX_ENERGY - EPS,
          use: () => {
            const chance = sync() * s.chance
            party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.gainEnergy(me, ENERGY.ult)
              modifiers.apply({ id: ids.ult, target: me, source: me, duration: { turns: 1, tick: 'turnEnd', countApplicationTurn: true } })
              const current = modifiers.get(me, ids.sync)
              if (current !== undefined) {
                modifiers.remove(me, ids.sync)
                applySync(current.chance, 1, true)
                syncChanged()
              }
              strike('ULT', { shape: 'single', scaling: s.ult, hit: 0, toughness: TOUGHNESS.ult }, 1)
            })
            followUp(chance)
          },
        },
      },

      quantities: {
        /** The chance that Soulsteel Sync is up. */
        soulsteel: sync,
        /** Follow-Ups so far, in expectation. */
        follow_ups: () => followUps,
      },

      attackerState,
      teammateState: () => ({ characterConditionals: {} }),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        modifiers.apply({ id: ids.technique, target: me, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
      },
    }
  },
}
