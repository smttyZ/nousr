import type { Battle, Member } from '../battle/battle'
import type { TurnInfo, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Lingsha (1222), Abundance, Fire, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1222`) and her ability script
 * (`ability-script.mjs 1222`). Fribbels (`Lingsha.ts`) prices the hits and heals. Ability levels are the eidolon's (E3: Ultimate and
 * Talent up; E5: Skill and Basic ATK up).
 *
 * - Basic ATK: 100% (110%) ATK, one enemy, toughness 30, +20 energy (B2: +10 more), +1 Skill Point.
 * - Skill: -1 SP, +30 energy, 80% (88%) ATK to all enemies (toughness 30), heals all allies, summons "Fuyuan" or adds 3 to its
 *   action count, then advances Fuyuan by 20% (a new Fuyuan too: the script sets its flag before the advance).
 * - Ultimate (110, then +5): E2's Break Effect, then "Befog" (+25% / 27% Break DMG taken, Super Break included, 2 turns) on all
 *   enemies, then 150% (162%) ATK to all (toughness 60), heals all, and Fuyuan advances by 100%. Text says 162% at E3; Fribbels
 *   has 165%. The text is followed.
 * - Fuyuan (a battle event: a summon on the timeline, 90 SPD, count 3, at most 5): on its turn it uses one count and launches a
 *   Follow-Up ATK: 75% (82.5%) ATK to all enemies and the same to one random enemy (toughness 30 each), then heals all allies.
 *   At 0 it leaves. It leaves with Lingsha.
 * - The random hit takes, in order (script `Lingsha_Passive_Target`): a Fire-weak enemy with toughness left, else any.
 *   Priced after the area hit (so an enemy that hit broke is out), split evenly over the choices (expected value).
 * - Technique: Fuyuan is summoned at the start of battle (no advance) and all enemies are Befogged for 2 turns.
 * - B1 Break Effect to ATK and Outgoing Healing: Fribbels' `beConversion`. B2: Basic ATK energy.
 *   B3: while Fuyuan is out, when an ally loses HP and a character is at 60% HP or less, Fuyuan attacks at once (an extra turn,
 *   so it is still a summon's action) without using a count. Cooldown 2, counted at the start of Lingsha's turns, from the attack
 *   (script `PointB3_CD`, on the caster, `ModifierPhase1End`).
 * - E1: Weakness Break Efficiency +50% (Fribbels). A broken enemy's DEF is 20% lower (Fribbels' switch; the debuff goes on before
 *   the Break DMG, script `OnBeforeBeingBreak`, and leaves when the bar refills). E2: all allies Break Effect +40% for 3 turns
 *   (Fribbels). E4: after Fuyuan acts, the ally with the lowest current HP is healed for 40% of her ATK. E6: while Fuyuan is out,
 *   all enemies' RES -20% (Fribbels), and Fuyuan's attack adds 4 hits of 50% ATK, toughness 15, each on a random enemy.
 *
 * IN-GAME CHECK:
 * - Whether an Ultimate used during Fuyuan's own turn advances it again. Read as no (the advance is lost).
 * - Whether the E6 RES reduction counts as a debuff on the enemy. Read as no (it is a field effect).
 * - Which "character in the team" the 60% rule reads: read as characters only, not memosprites.
 * - The Befog's 2 turns count at the end of the enemy's turns.
 *
 * NOT MODELLED: dispelling a debuff (allies carry none), the Technique's overworld part, crowd control on Lingsha stopping
 * Fuyuan's Ember's Echo attack, waves.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const B2_ENERGY = 10
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

export const FUYUAN_SPD = 90
const FUYUAN_COUNT = 3
const FUYUAN_MAX_COUNT = 5
const SKILL_COUNT = 3
const SKILL_ADVANCE = 0.2
const ULT_ADVANCE = 1
const ECHO_HP = 0.6
const ECHO_COOLDOWN = 2
const BEFOG_TURNS = 2
const E2_TURNS = 3
const E4_HEAL_SHARE = 0.4
const E6_HITS = 4
const E6_SCALING = 0.5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_FUYUAN = 30
const TOUGHNESS_E6 = 15

export const BEFOG = 'lingsha.befog'
export const E1_DEF_DOWN = 'lingsha.e1_def_down'
export const E2_BE = 'lingsha.e2_break_effect'
export const ECHO_CD = 'lingsha.echo_cooldown'

export const fuyuanId = (me: string): UnitId => `${me}.fuyuan`

/** Ability multiples by eidolon (in-game Lv6/7 and Lv10/12 lines). */
export function lingshaScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e5 ? 1.1 : 1,
    skill: e5 ? 0.88 : 0.8,
    ult: e3 ? 1.62 : 1.5,
    fuyuan: e3 ? 0.825 : 0.75,
    befog: e3 ? 0.27 : 0.25,
  }
}

type HealAbility = 'SKILL_HEAL' | 'ULT_HEAL' | 'FUA_HEAL'
/** Where each heal's share of ATK and flat amount stand in the level table. */
const HEAL_ROWS = {
  SKILL_HEAL: { key: 'skill', skill: '122202', share: 1, flat: 2 },
  ULT_HEAL: { key: 'ult', skill: '122203', share: 1, flat: 2 },
  FUA_HEAL: { key: 'talent', skill: '122204', share: 2, flat: 3 },
} as const

export const Lingsha: Kit = {
  characterId: '1222',
  path: 'Abundance',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = lingshaScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '122201', 0),
      skill: base.skill * lv.ratio('skill', '122202', 0),
      ult: base.ult * lv.ratio('ult', '122203', 0),
      fuyuan: base.fuyuan * lv.ratio('talent', '122204', 1),
    }
    // Fribbels applies Befog at the maximum level (K15a).
    const befogDelta = lv.delta('ult', '122203', 3)
    const fuyuan = fuyuanId(me)

    let count = 0
    let echoQueued = false

    const onField = () => battle.isSummon(fuyuan)
    const standing = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    /** Every ally: the characters and their memosprites that stand. */
    const allies = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter(standing)

    // ---------------------------------------------------------------- heals

    /** One heal's amount at the member's level: the kernel's amount (maximum level, Outgoing Healing in it) scaled by the level's formula. */
    const healOf = (ability: HealAbility): number => {
      const amount = battle.healAmount(me, ability)
      const row = HEAL_ROWS[ability]
      if (!lv.below(row.key)) return amount
      const atk = battle.combatStats(me).ATK
      const at = (level: number) => lv.value(row.key, row.skill, row.share, level) * atk + lv.value(row.key, row.skill, row.flat, level)
      return (amount * at(lv.level(row.key))) / at(lv.max(row.key))
    }
    const healAll = (ability: HealAbility) => {
      const amount = healOf(ability)
      for (const unit of allies()) party.heal(unit, amount, me)
    }
    /** E4 has no Fribbels hit: 40% of ATK with the Outgoing Healing the kernel gives her Talent heal. */
    const e4Heal = () => {
      let lowest: UnitId | undefined
      for (const unit of allies()) if (lowest === undefined || party.get(unit).hp < party.get(lowest).hp - 1e-9) lowest = unit
      if (lowest === undefined) return
      party.heal(lowest, E4_HEAL_SHARE * battle.combatStats(me).ATK * (1 + battle.combatStats(me).OHB), me)
    }

    // ---------------------------------------------------------------- Fuyuan

    /** One hit on a random enemy: a Fire-weak enemy with toughness left, else any, each at the same chance. */
    const randomHit = (scaling: number, toughness: number) => {
      const fireWeak = battle.weaknesses === 'all' || battle.weaknesses.includes('Fire')
      const unbroken = fireWeak ? enemies.ids.filter((id) => !enemies.isBroken(id)) : []
      const pool = unbroken.length > 0 ? unbroken : enemies.ids
      battle.attack({
        attacker: me,
        ability: 'FUA',
        parts: pool.map((target) => ({
          shape: 'single' as const,
          target,
          scaling: scaling / pool.length,
          hit: 0,
          toughness: toughness / pool.length,
          random: { hits: 1, chance: 1 / pool.length },
        })),
      })
    }

    const fuyuanAttack = (action: 'fuyuan' | 'fuyuan_echo') => {
      battle.performAction(me, action, 'followUp', () => {
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{ shape: 'aoe', scaling: s.fuyuan, hit: 0, toughness: TOUGHNESS_FUYUAN }],
        })
        randomHit(s.fuyuan, TOUGHNESS_FUYUAN)
        if (e >= 6) for (let i = 0; i < E6_HITS; i++) randomHit(E6_SCALING, TOUGHNESS_E6)
        healAll('FUA_HEAL')
        if (e >= 4) e4Heal()
      })
    }

    const leave = () => {
      battle.removeSummon(fuyuan)
      count = 0
      echoQueued = false
    }

    function fuyuanTurn(turn: TurnInfo): void {
      if (turn.extra) {
        echoQueued = false
        modifiers.apply({ id: ECHO_CD, target: me, source: me, duration: { turns: ECHO_COOLDOWN, tick: 'turnStart' } })
        fuyuanAttack('fuyuan_echo')
        return
      }
      count -= 1
      fuyuanAttack('fuyuan')
      if (count <= 0) leave()
    }

    const summon = () => {
      battle.addSummon({ id: fuyuan, owner: me, baseSpd: FUYUAN_SPD, takeTurn: fuyuanTurn })
      count = FUYUAN_COUNT
      echoQueued = false
    }

    const advanceFuyuan = (share: number) => {
      // Its gauge is already refilled for a turn in progress: an advance then would give a second turn.
      if (onField() && timeline.activeTurn?.unit !== fuyuan) timeline.advance(fuyuan, share)
    }

    // ---------------------------------------------------------------- B3, E1

    if (lv.major(3)) {
      timeline.bus.on('hpLost', ({ unit }) => {
        if (!battle.isAlly(unit) || !onField() || echoQueued || modifiers.has(me, ECHO_CD)) return
        const low = battle.members.some(({ key }) => standing(key) && party.get(key).hp <= ECHO_HP * party.get(key).maxHp + 1e-9)
        if (!low) return
        echoQueued = true
        timeline.grantExtraTurn(fuyuan)
      })
    }

    if (e >= 1) {
      timeline.bus.on('weaknessBreaking', ({ enemy }) => {
        if (standing(me)) battle.applyDebuff({ id: E1_DEF_DOWN, target: enemy, source: me })
      })
      timeline.bus.on('toughnessRecovered', ({ enemy }) => modifiers.remove(enemy, E1_DEF_DOWN))
    }

    const befogAll = () => {
      for (const enemy of enemies.ids) {
        battle.applyDebuff({ id: BEFOG, target: enemy, source: me, duration: { turns: BEFOG_TURNS, tick: 'turnEnd' } })
      }
    }

    // ---------------------------------------------------------------- the kernel

    const fieldState = (unit: UnitId, enemy: UnitId) => ({
      befogState: battle.presence(enemy, BEFOG) > 0,
      e1DefShred: e >= 1 && battle.presence(enemy, E1_DEF_DOWN) > 0,
      e2BeBuff: e >= 2 && modifiers.has(unit, E2_BE),
      e6ResShred: e >= 6 && onField(),
    })
    const befogLevel = (enemy: UnitId): InjectedBuff[] =>
      battle.presence(enemy, BEFOG) > 0 ? levelBuff('VULNERABILITY', befogDelta, 'team', 'Lingsha Befog', { damageType: 'BREAK' }) : []

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY + (lv.major(2) ? B2_ENERGY : 0))
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }] })
              if (onField()) count = Math.min(FUYUAN_MAX_COUNT, count + SKILL_COUNT)
              else summon()
              healAll('SKILL_HEAL')
              advanceFuyuan(SKILL_ADVANCE)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, Math.max(0, party.get(me).energy - MAX_ENERGY))
              if (e >= 2) {
                for (const { key } of battle.members) {
                  if (standing(key)) modifiers.apply({ id: E2_BE, target: key, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
                }
              }
              befogAll()
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              healAll('ULT_HEAL')
              advanceFuyuan(ULT_ADVANCE)
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        fuyuan: () => onField(),
        fuyuan_count: () => (onField() ? count : 0),
        echo_ready: () => !modifiers.has(me, ECHO_CD),
      },

      attackerState: (enemy) => ({
        characterConditionals: { ...fieldState(me, enemy), beConversion: lv.major(1) },
        injectedBuffs: befogLevel(enemy),
      }),

      teammateState: (attacker: Member, enemy: UnitId) => ({
        characterConditionals: fieldState(attacker.key, enemy),
        injectedBuffs: befogLevel(enemy),
      }),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        summon()
        befogAll()
      },
    }
  },
}
