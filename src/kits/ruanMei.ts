import type { Battle, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Ruan Mei (1303), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1303`), the ability script
 * (`ability-script.mjs 1303`, Avatar_RuanMei_00_Ability.json) and Fribbels' `conditionals/character/1300/RuanMei.ts`.
 * Harmony, Ice, 130 energy. Values below are Skill/Ultimate/Talent level 10 (12 with E3 / E5).
 *
 * - Basic ATK: 100% ATK Ice to one enemy (110% at E5), +20 energy, +1 Skill Point, toughness 30.
 * - Skill: -1 Skill Point, +30 energy. Overtone for 3 turns, counted at the start of her turns: all allies' DMG +32% (35.2%) and
 *   Weakness Break Efficiency +50%.
 * - Ultimate: costs 130, +5 energy. A Zone for 2 turns (E6: 3), counted at the start of her turns: all allies' RES PEN +25% (27%),
 *   and their attacks apply Thanatoplum Rebloom to the enemies hit. When such an enemy tries to recover from Weakness Break, the
 *   Rebloom deals 50% (54%) of her Ice Break DMG, the break goes on, and its action is delayed by 20% of her Break Effect + 10%. It cannot
 *   be given it again until it has recovered.
 * - Talent: teammates' SPD +10% (10.4%), not her own. When an ally breaks a Weakness, she deals 120% (132%) of her Ice Break DMG.
 * - Traces: B1 all allies' Break Effect +20%. B2 +5 energy at the start of her turns. B3 her Skill adds 6% DMG per 10% of her Break
 *   Effect above 120%, at most 36%.
 * - Technique: the Skill is used at battle start without a Skill Point.
 * - E1 all allies ignore 20% DEF while the Zone is out. E2 all allies' ATK +40% against Weakness Broken enemies. E3 / E5 levels.
 *   E4 a Weakness Break gives her Break Effect +100% for 3 turns. E6 Zone +1 turn, Talent Break DMG multiplier +200%.
 *
 * Text, script and Fribbels:
 * - Fribbels applies the B3 bonus to her own DMG whether or not Overtone is up and whether or not the trace is unlocked. The kit
 *   cancels it outside Overtone. Teammates get it through the `teamDmgBuff` slider, only during Overtone.
 * - The Talent's Break DMG and the Rebloom's go through `battle.dealBreakDamage`. The script computes both with the Break formula
 *   (`ByBreakDamage`, with the enemy's max toughness), as that does.
 * - The Talent listens to every break by an ally that is not a battle event (script: `RemoveBattleEvent`), herself included.
 * - E4 is applied on `OnBeforeBeingBreak` (script), so the breaking Break DMG and Talent already have it. Its Lifetime counts at her
 *   turn end (the script names no moment).
 * - The Rebloom is applied after an attack (`OnListenAfterAttack`), so the attack that breaks an enemy leaves it on that enemy.
 *   On an enemy that only random hits reached, it is there with that chance. It stays after the Zone ends (the script's enemy
 *   modifier is not removed with the Zone). It is not counted as a debuff.
 * - The Rebloom's damage is an action of kind `trigger` (not a Follow-Up ATK). It happens at the enemy's turn start, while it is
 *   still broken, so it is priced against a broken enemy.
 * - The enemy's turn passes with the Rebloom and it stays broken; its next turn comes after the delay alone, not a full gauge more
 *   (`Enemies.extendBreak`). A Rebloom that is there only with a chance (random hits) deals that share of its damage, and extends
 *   the break when the chance is at least one half.
 * - The B3 value follows her Break Effect as last read (turn start, action start and end, each break).
 *
 * IN-GAME CHECK: whether Thanatoplum Rebloom counts as a debuff (read as no).
 * IN-GAME CHECK: whether a Lightning-Lord (battle event) break gives no Talent Break DMG (read as none).
 * IN-GAME CHECK: whether the Technique's free Skill gives its 30 energy (read as yes).
 *
 * NOT MODELLED:
 * - The Technique's effects outside Memory of Chaos (Simulated Universe).
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TURN_ENERGY = 5
const TOUGHNESS_BASIC = 30

const SKILL_TURNS = 3
const ZONE_TURNS = 2
const E4_TURNS = 3
const E4_BE = 1
const E6_TALENT = 2
/** The Rebloom's action delay: a share of her Break Effect and a flat part, the same at every level. */
const delay = { perBreakEffect: 0.2, flat: 0.1 }
const B3_FLOOR = 1.2
const B3_STEP = 0.1
const B3_PER_STEP = 0.06
const B3_CAP = 0.36

export const OVERTONE = 'ruan_mei.overtone'
export const ZONE = 'ruan_mei.zone'
export const SPD_BUFF = 'ruan_mei.talent_spd'
export const E4_MODIFIER = 'ruan_mei.e4_be'

export function ruanMeiScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Ultimate +2, Talent +2
  const e5 = eidolon >= 5 // Skill +2, Basic ATK +1
  return {
    basic: e5 ? 1.1 : 1.0,
    skillDmg: e5 ? 0.352 : 0.32,
    resPen: e3 ? 0.27 : 0.25,
    rebloom: e3 ? 0.54 : 0.5,
    spd: e3 ? 0.104 : 0.1,
    talentBreak: (e3 ? 1.32 : 1.2) + (eidolon >= 6 ? E6_TALENT : 0),
  }
}

/** B3's DMG bonus for a Break Effect (fraction). */
export function ruanMeiTraceDmg(breakEffect: number): number {
  const steps = Math.floor((breakEffect - B3_FLOOR) / B3_STEP + 1e-9)
  return Math.min(B3_CAP, Math.max(0, steps) * B3_PER_STEP)
}

export const RuanMei: Kit = {
  characterId: '1303',
  path: 'Harmony',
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
    const s = ruanMeiScalings(e)
    const basicScaling = s.basic * lv.ratio('basic', '130301', 0)
    const rebloomMultiple = s.rebloom * lv.ratio('ult', '130303', 4)
    // E6's +200% is flat: only the Talent's own multiplier follows its level.
    const talentBase = s.talentBreak - (e >= 6 ? E6_TALENT : 0)
    const talentMultiple = talentBase * lv.ratio('talent', '130304', 1) + (e >= 6 ? E6_TALENT : 0)
    const spdPct = s.spd * lv.ratio('talent', '130304', 0)
    // Fribbels applies the Skill's DMG, the Zone's RES PEN and the Talent's SPD at the maximum level (K15a).
    const skillDelta = lv.delta('skill', '130302', 0)
    const resPenDelta = lv.delta('ult', '130303', 0)
    const spdDelta = lv.delta('talent', '130304', 0)

    /** Her combat Break Effect as last read. */
    let be = 0
    /** Thanatoplum Rebloom per enemy: the chance it is there. */
    const rebloom = new Map<UnitId, number>()
    /** Enemies whose Rebloom has gone off and that have not recovered yet: it cannot be applied again (`PassiveArea_EnemyCD`). */
    const spent = new Set<UnitId>()
    /** The actions in progress, innermost last: a battle event's break gives no Talent DMG. */
    const running: (string | undefined)[] = []

    const down = () => party.get(me).downed
    const overtone = () => !down() && modifiers.has(me, OVERTONE)
    const zone = () => !down() && modifiers.has(me, ZONE)

    const refreshBe = () => {
      if (!down()) be = battle.combatStats(me).BE
    }
    const traceDmg = () => (overtone() && lv.major(3) ? ruanMeiTraceDmg(be) : 0)

    const teammates = (): UnitId[] =>
      battle.members
        .flatMap((m) => [m.key, ...battle.memospritesOf(m.key)])
        .filter((unit) => unit !== me && timeline.has(unit))

    const giveSpd = (unit: UnitId) => {
      if (!down() && timeline.has(unit)) modifiers.apply({ id: SPD_BUFF, target: unit, source: me, spdPct })
    }

    /** The Skill's effect, for the Skill and the Technique (which pays no Skill Point). */
    const castSkill = (free: boolean) =>
      battle.performAction(me, 'skill', 'skill', () => {
        if (!free) battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY)
        modifiers.apply({ id: OVERTONE, target: me, source: me, duration: { turns: SKILL_TURNS, tick: 'turnStart' } })
      })

    timeline.bus.on('memospriteAdded', ({ unit }) => giveSpd(unit))
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      modifiers.remove(me, OVERTONE)
      modifiers.remove(me, ZONE)
      modifiers.remove(me, E4_MODIFIER)
      for (const u of timeline.units()) modifiers.remove(u, SPD_BUFF)
      rebloom.clear()
    })

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me && lv.major(2) && !down()) party.gainEnergy(me, TURN_ENERGY)
      refreshBe()
    })

    // Before `Enemies` refills the bar (priority 0): the enemy is still broken.
    timeline.bus.on('turnStart', ({ unit }) => {
      const chance = rebloom.get(unit)
      if (chance === undefined || down()) return
      // A frozen enemy stays broken through this turn: it recovers at the next one.
      if (!battle.enemies.isBroken(unit) || battle.enemies.isFrozen(unit)) return
      rebloom.delete(unit)
      if (chance >= 0.5) {
        spent.add(unit)
        refreshBe()
        battle.enemies.extendBreak(unit, delay.perBreakEffect * be + delay.flat)
      }
      battle.performAction(me, 'thanatoplum_rebloom', 'trigger', () => {
        battle.dealBreakDamage(me, unit, rebloomMultiple * chance)
      })
    }, { priority: 10 })

    timeline.bus.on('toughnessRecovered', ({ enemy }) => {
      spent.delete(enemy)
    })

    timeline.bus.on('actionStarted', ({ summon }) => {
      running.push(summon)
      refreshBe()
    })
    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      running.pop()
      refreshBe()
      if (!zone() || action.summon !== undefined || action.kind === 'trigger' || !battle.isAlly(action.actor)) return
      for (const enemy of action.enemiesHit) {
        if (spent.has(enemy)) continue
        const miss = (1 - (rebloom.get(enemy) ?? 0)) * (1 - action.hitChance[enemy]!)
        if (miss < 1) rebloom.set(enemy, 1 - miss)
      }
    })

    // E4: before the Break DMG.
    timeline.bus.on('weaknessBreaking', () => {
      if (e >= 4 && !down()) {
        modifiers.apply({ id: E4_MODIFIER, target: me, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
      }
      refreshBe()
    })

    timeline.bus.on('weaknessBroken', ({ enemy }) => {
      if (down() || running.at(-1) !== undefined) return
      battle.dealBreakDamage(me, enemy, talentMultiple)
    })

    const e2On = (enemy: UnitId) => e >= 2 && !down() && battle.enemies.isBroken(enemy)

    /** What the levels below maximum take off Fribbels' buffs (K15a). */
    const levelBuffs = (): InjectedBuff[] => [
      ...(overtone() ? levelBuff('DMG_PERCENT', skillDelta, 'team', 'Ruan Mei Skill DMG') : []),
      ...(zone() ? levelBuff('RES_PEN', resPenDelta, 'team', 'Ruan Mei Zone RES PEN') : []),
    ]

    /** Fribbels adds B3 to her own DMG whatever Overtone and the trace say: take it back when it does not apply. */
    const ownTraceFix = (): InjectedBuff[] => {
      const fribbels = down() ? 0 : ruanMeiTraceDmg(be)
      const off = traceDmg() - fribbels
      return off === 0 ? [] : [{ stat: 'DMG_PERCENT', value: off, target: 'self', label: 'Ruan Mei trace without Overtone' }]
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
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: basicScaling, hit: 0, toughness: TOUGHNESS_BASIC }],
              })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () => castSkill(false),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              modifiers.apply({
                id: ZONE,
                target: me,
                source: me,
                duration: { turns: ZONE_TURNS + (e >= 6 ? 1 : 0), tick: 'turnStart' },
              })
            }),
        },
      },

      quantities: {
        overtone_turns_left: () => modifiers.get(me, OVERTONE)?.turnsLeft ?? 0,
        zone_turns_left: () => modifiers.get(me, ZONE)?.turnsLeft ?? 0,
        target_rebloom: () => rebloom.has(battle.primary),
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          skillOvertoneBuff: overtone(),
          teamBEBuff: lv.major(1) && !down(),
          ultFieldActive: zone(),
          e2AtkBoost: e2On(enemy),
          e4BeBuff: e >= 4 && !down() && modifiers.has(me, E4_MODIFIER),
        },
        injectedBuffs: [...levelBuffs(), ...ownTraceFix()],
      }),

      teammateState: (_attacker, enemy) => ({
        characterConditionals: {
          skillOvertoneBuff: overtone(),
          teamSpdBuff: !down(),
          teamBEBuff: lv.major(1) && !down(),
          ultFieldActive: zone(),
          e2AtkBoost: e2On(enemy),
          teamDmgBuff: traceDmg(),
        },
        injectedBuffs: [
          ...levelBuffs(),
          ...(down() ? [] : levelBuff('SPD_PERCENT', spdDelta, 'team', 'Ruan Mei talent SPD')),
        ],
      }),

      onBattleStart: ({ techniques }) => {
        for (const unit of teammates()) giveSpd(unit)
        refreshBe()
        if (techniques) castSkill(true)
      },
    }
  },
}
