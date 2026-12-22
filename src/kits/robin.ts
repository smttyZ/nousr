import type { Battle, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import { ACTION_GAUGE } from '../engine/timeline'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Robin (1309), the original one (not Robin • Summeretto), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1309`),
 * the ability script (`ability-script.mjs 1309`) and Fribbels' `conditionals/character/1300/Robin.ts`. Harmony, Physical, 160 energy.
 *
 * - Basic ATK (Wingflip White Noise): +20 energy, +1 Skill Point, 100% ATK Physical to one enemy (110% at E5), toughness 30.
 * - Skill (Pinion's Aria): +30 energy, -1 Skill Point. All allies deal 50% more DMG (55% at E3) for 3 turns, counted down at the start
 *   of each of her turns. She takes no turns in Concerto, so it does not count down there.
 * - Ultimate (Vox Harmonique, Opus Cosmique): costs 160, +5 energy. Concerto: all teammates (memosprites included) act at once;
 *   she takes no turn; a countdown (fixed SPD 90, which nothing else can advance or delay) ends it, and then she acts at once.
 *   While in Concerto all allies' ATK is up by 22.8% of her ATK + 200 (24.32% + 230 at E3), and after every attack by an ally she
 *   deals 120% of her ATK (129.6%) Physical Additional DMG once, with CRIT Rate fixed at 100% and CRIT DMG fixed at 150%.
 * - Talent (Tonal Resonance): all allies' CRIT DMG +20% (23% at E5); after an ally attacks she regenerates 2 energy (3 at E2), her
 *   own attacks included. The energy is affected by Energy Regeneration Rate (script: `ModifySPNew AddValue`).
 * - Traces: B1 her action advances 25% at battle start; B2 allies' Follow-Up CRIT DMG +25% in Concerto; B3 Skill +5 energy.
 * - Technique: 5 energy at the start of each wave (there is one wave). The dimension itself changes nothing here.
 * - E1 RES PEN +24% in Concerto. E2 SPD +16% in Concerto, Talent energy +1. E3 Skill and Ultimate levels. E4 Effect RES +50% in
 *   Concerto. E5 Basic ATK and Talent levels. E6 the Additional DMG's CRIT DMG +450% (600% in all) for the next 8 of them, reset
 *   by each Ultimate.
 *
 * Pricing. Basic ATK is Fribbels' `BASIC` hit 0. The Additional DMG is Fribbels' own hit for it: `UNIQUE` hit 0, a standard Additional
 * DMG hit with `crOverride` 1 and `cdOverride` 1.5 (6.0 with `e6UltCDBoost`), which exists only while `concertoActive` is on. So it is
 * dealt as `attack({ ability: 'UNIQUE' })`, not through `extraHits` (which has no fixed CRIT). Every switch is a live value. Her ATK buff
 * is priced by Fribbels as a flat part and a share of her own ATK; a teammate gets `teammateATKValue`, her ATK without the buff itself,
 * which the kit reads with `Battle.combatStats` while `concertoActive` is held off (`teammateState` cannot ask the kernel). The script
 * (`MAvatar_Robin_00_Skill03Area`) takes `Attack - AttackConvert`, so the buff never feeds itself, and re-reads it when her ATK changes;
 * the kit re-reads it at every turn start, action start and end, and at her Ultimate.
 *
 * Text, script and Fribbels:
 * - "after every attack by ally targets": the script's energy listener drops battle events (`RemoveBattleEvent`) and the Additional DMG
 *   sits on team members only, so a summon's action (Lightning-Lord) gives neither; a memosprite's gives both. An action of kind
 *   `trigger` is not an attack.
 * - The Additional DMG goes to 1 random enemy among those the attack hit (script: `Retarget` over `AttackTargetList`), split here by
 *   each enemy's chance of having been hit.
 * - Fribbels applies the Follow-Up CRIT DMG trace to a teammate only; she has no Follow-Up ATK, so nothing is missing.
 * - Fribbels applies the Skill, Talent and Ultimate buffs at the maximum level, so lower levels are corrected by injecting the
 *   difference (K15a).
 *
 * IN-GAME CHECK: a summon's (Lightning-Lord's) attack gives Robin no energy and no Additional DMG.
 * IN-GAME CHECK: a Joint ATK gives one instance, not one per participant.
 * IN-GAME CHECK: the order of the teammates advanced by her Ultimate is read as the order they were already due in.
 * IN-GAME CHECK: an Ultimate used on an ally's turn before it acts advances that ally to act again straight after (the engine's rule).
 *
 * NOT MODELLED:
 * - Crowd Control: immunity in Concerto and E4's dispel (no ally is ever crowd-controlled here), and forced control ending Concerto.
 * - ATK that a teammate converted into hers is counted in the base of her ATK buff (the script excludes it; the kernel does not report it).
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const TRACE_SKILL_ENERGY = 5
const ULT_ENERGY = 5
const TALENT_ENERGY = 2
const E2_TALENT_ENERGY = 1
const TECHNIQUE_ENERGY = 5

const TOUGHNESS_BASIC = 30
const START_ADVANCE = 0.25
const SKILL_TURNS = 3
const COUNTDOWN_SPD = 90
const E2_SPD = 0.16
export const E6_TRIGGERS = 8

export const SKILL_MODIFIER = 'robin.pinions_aria'
export const E2_SPD_MODIFIER = 'robin.e2_spd'

export const concertoCountdownId = (me: string): UnitId => `${me}.concerto_countdown`

/** Ability numbers by eidolon, from the in-game Lv10 / Lv12 lines (Basic ATK Lv6 / Lv7). */
export function robinScalings(eidolon: number) {
  const skillUltUp = eidolon >= 3 // E3: Skill +2, Ultimate +2
  return {
    basic: eidolon >= 5 ? 1.1 : 1.0,
    additional: skillUltUp ? 1.296 : 1.2,
  }
}

export const Robin: Kit = {
  characterId: '1309',
  path: 'Harmony',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = robinScalings(e)
    const basicScaling = base.basic * lv.ratio('basic', '130901', 0)
    const additionalScaling = base.additional * lv.ratio('ult', '130903', 3)
    // Fribbels applies the buffs at the maximum level (K15a).
    const skillDmgDelta = lv.delta('skill', '130902', 0)
    const talentCdDelta = lv.delta('talent', '130904', 0)
    const atkShareDelta = lv.delta('ult', '130903', 0)
    const atkFlatDelta = lv.delta('ult', '130903', 2)
    const countdown = concertoCountdownId(me)

    let concerto = false
    /** E6: Additional DMG left with the raised CRIT DMG. */
    let e6Left = 0
    /** Her ATK without the Concerto buff, as `Battle.combatStats` last gave it. */
    let atk = 0
    /** Set while the kit reads that ATK: her own request then has Concerto off. */
    let readingAtk = false

    const down = () => party.get(me).downed

    const refreshAtk = () => {
      if (!concerto || down()) return
      readingAtk = true
      try {
        atk = battle.combatStats(me).ATK
      } finally {
        readingAtk = false
      }
    }

    /** Every ally unit but her: teammates and memosprites. */
    const teammates = (): UnitId[] =>
      battle.members
        .flatMap((m) => [m.key, ...battle.memospritesOf(m.key)])
        .filter((unit) => unit !== me && timeline.has(unit) && !party.get(unit).downed && !party.isDeparted(unit))

    /** "makes all teammates immediately take action", keeping the order they were due in (the last advanced goes first). */
    const advanceTeammates = () => {
      const units = teammates()
      const due = timeline.order().map((o) => o.unit).filter((unit) => units.includes(unit))
      const frozen = units.filter((unit) => timeline.isSuspended(unit))
      for (const unit of [...frozen, ...due.reverse()]) timeline.advance(unit, 1)
    }

    const giveSpd = (unit: UnitId) => {
      if (e >= 2 && timeline.has(unit)) modifiers.apply({ id: E2_SPD_MODIFIER, target: unit, source: me, spdPct: E2_SPD })
    }

    const endConcerto = () => {
      concerto = false
      e6Left = 0
      battle.removeSummon(countdown)
      for (const unit of timeline.units()) modifiers.remove(unit, E2_SPD_MODIFIER)
    }

    /** "When the countdown's turn begins, Robin exits the Concerto state and immediately takes action." */
    function countdownTurn(): void {
      endConcerto()
      if (down() || !timeline.has(me)) return
      timeline.resume(me, { gauge: ACTION_GAUGE })
      timeline.advance(me, 1)
    }

    /** The Additional DMG on 1 random enemy the attack hit. */
    const dealAdditional = (action: EngineEvents['actionUsed']) => {
      const total = action.enemiesHit.reduce((sum, enemy) => sum + action.hitChance[enemy]!, 0)
      if (!(total > 0)) return
      battle.attack({
        attacker: me,
        ability: 'UNIQUE',
        parts: action.enemiesHit.map((target) => {
          const chance = action.hitChance[target]! / total
          return { shape: 'single' as const, target, scaling: additionalScaling * chance, hit: 0, additional: true, random: { hits: 1, chance, group: 'concerto' } }
        }),
      })
      if (e6Left > 0) e6Left -= 1
    }

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) endConcerto()
    })
    timeline.bus.on('memospriteAdded', ({ unit }) => {
      if (concerto) giveSpd(unit)
    })
    timeline.bus.on('turnStart', () => refreshAtk())
    timeline.bus.on('actionStarted', () => refreshAtk())

    timeline.bus.on('actionUsed', (action) => {
      if (down() || !battle.isAlly(action.actor) || action.summon !== undefined || action.kind === 'trigger') return
      if (!(action.expectedEnemiesHit > 0)) return
      party.gainEnergy(me, TALENT_ENERGY + (e >= 2 ? E2_TALENT_ENERGY : 0))
      if (!concerto) return
      refreshAtk()
      dealAdditional(action)
    })

    /** An Ultimate used on her own turn leaves that turn with no action: in Concerto she "cannot enter her turn or take action". */
    const inTurn = (use: () => void) => {
      if (!concerto) use()
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            inTurn(() =>
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                party.gainEnergy(me, BASIC_ENERGY)
                battle.attack({
                  attacker: me,
                  ability: 'BASIC',
                  parts: [{ shape: 'single', scaling: basicScaling, hit: 0, toughness: TOUGHNESS_BASIC }],
                })
              }),
            ),
        },

        skill: {
          kind: 'skill',
          canUse: () => concerto || battle.skillPoints >= 1,
          use: () =>
            inTurn(() =>
              battle.performAction(me, 'skill', 'skill', () => {
                battle.spendSkillPoints(1)
                party.gainEnergy(me, SKILL_ENERGY)
                if (lv.major(3)) party.gainEnergy(me, TRACE_SKILL_ENERGY)
                modifiers.apply({ id: SKILL_MODIFIER, target: me, source: me, duration: { turns: SKILL_TURNS, tick: 'turnStart' } })
              }),
            ),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => !concerto && party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              concerto = true
              e6Left = e >= 6 ? E6_TRIGGERS : 0
              timeline.suspend(me)
              for (const unit of teammates()) giveSpd(unit)
              advanceTeammates()
              battle.addSummon({ id: countdown, owner: me, baseSpd: COUNTDOWN_SPD, takeTurn: countdownTurn })
              refreshAtk()
            }),
        },
      },

      quantities: {
        concerto: () => concerto,
        skill_turns_left: () => modifiers.get(me, SKILL_MODIFIER)?.turnsLeft ?? 0,
        e6_triggers_left: () => e6Left,
      },

      attackerState: () => {
        const singing = concerto && !readingAtk
        return {
          injectedBuffs: buffs(singing),
          characterConditionals: {
            concertoActive: singing,
            skillDmgBuff: modifiers.has(me, SKILL_MODIFIER),
            talentCdBuff: !down(),
            e1UltResPen: e >= 1 && singing,
            e2UltSpdBuff: e >= 2 && singing,
            e4TeamResBuff: e >= 4 && singing,
            e6UltCDBoost: e >= 6 && e6Left > 0,
          },
        }
      },

      teammateState: (_attacker: Member): TeammateState => ({
        injectedBuffs: buffs(concerto),
        characterConditionals: {
          concertoActive: concerto,
          skillDmgBuff: modifiers.has(me, SKILL_MODIFIER),
          talentCdBuff: !down(),
          teammateATKValue: concerto ? atk : 0,
          traceFuaCdBoost: lv.major(2),
          e1UltResPen: e >= 1 && concerto,
          e2UltSpdBuff: e >= 2 && concerto,
          e4TeamResBuff: e >= 4 && concerto,
        },
      }),

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) timeline.advance(me, START_ADVANCE)
        if (techniques) party.gainEnergy(me, TECHNIQUE_ENERGY)
      },
    }

    /** What the levels below maximum take off Fribbels' buffs (K15a). */
    function buffs(singing: boolean): InjectedBuff[] {
      const atkDelta = singing ? atkShareDelta * atk + atkFlatDelta : 0
      return [
        ...(modifiers.has(me, SKILL_MODIFIER) ? levelBuff('DMG_PERCENT', skillDmgDelta, 'team', 'Robin Skill DMG') : []),
        ...(down() ? [] : levelBuff('CRIT_DMG', talentCdDelta, 'team', 'Robin talent CRIT DMG')),
        ...levelBuff('ATK', atkDelta, 'team', 'Robin Concerto ATK'),
        ...levelBuff('UNCONVERTIBLE_ATK', atkDelta, 'team', 'Robin Concerto ATK'),
      ]
    }
  },
}
