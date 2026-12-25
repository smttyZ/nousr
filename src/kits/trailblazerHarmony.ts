import type { Battle, Member } from '../battle/battle'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Trailblazer (Harmony; 8005, and 8006, which is the same kit), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 8005`),
 * the ability script (`ability-script.mjs 8005`, Avatar_PlayerBoy_20_Ability.json) and Fribbels' `TrailblazerHarmony.ts`. Harmony,
 * Imaginary, 140 energy. All damage is priced by Fribbels.
 *
 * 8005 and 8006: the two texts differ in one word (the Basic ATK says "enemy target" / "enemy"), the level tables are equal and the
 * technique parameters are equal. The two ability scripts differ in animation events only.
 *
 * Numbers (maximum level / with its eidolon): Basic 100% (110% E5). Skill 50% (55% E3) on the target, then 4 bounces (6 at E6) of the
 * same. Talent energy 10 (11 E3). Ultimate Break Effect +30% (33% E5). Energy: Basic +20, Skill +6 per hit (script: every hit has
 * SPHitRatio 1), Ultimate costs 140 and gives +5. Toughness: Basic 30; Skill 30 on the first hit (60 with trace B2) and 15 per bounce
 * (script: the bounce's StanceValue is the first hit's x 0.5; Fribbels has 30 per bounce and none for the first hit, which only its
 * own toughness-based numbers read).
 *
 * - Ultimate, Backup Dancer: on all allies for 3 turns, counted down at the start of HER turns (script: ModifierPhase1End); it ends
 *   when she is downed. Break Effect up, and every ally attack turns the toughness it takes off a Weakness Broken enemy into one
 *   instance of Super Break DMG (`battle.superBreak`), at 100%, times trace B1. Memosprites are allies (script:
 *   AllTeammateWithUnselectable); battle events (Lightning-Lord, the Souldragon) are not (RemoveBattleEvent).
 *   Each ally also gets a marker modifier, so that equipment reads this as an Ultimate used on allies (Watchmaker).
 * - Trace B1 "Dance With the One": Super Break DMG x 1.2 / 1.3 / 1.4 / 1.5 / 1.6 with 5 or more / 4 / 3 / 2 / 1 enemies.
 * - Trace B2 "Shuffle Along": the Skill's first hit takes twice the toughness.
 * - Trace B3 "Hat of the Theater": an ally's Weakness Break delays the enemy 30% more.
 * - Talent: energy when any enemy's Weakness is broken (scaled by Energy Regeneration Rate: script ModifySPNew AddValue).
 * - E1: after the first Skill, 1 Skill Point. E2: Energy Regeneration Rate +25% for 3 of her turns from battle start.
 * - E4: teammates (not herself) get Break Effect equal to 15% of hers, live, while she is on the field. The script reads her
 *   BreakDamageAddedRatioBase and gives it as BreakDamageAddedRatioConvert: Break Effect that another stat or character converted
 *   into hers does not count, and what she gives cannot be converted again.
 * - E6: 2 more bounces.
 * - Technique: all allies Break Effect +30% for 2 of their turns from battle start.
 *
 * E4 is read from the kernel at turn and action boundaries and whenever a modifier of hers changes (a teammate's state may not ask
 * the kernel). Converted Break Effect that a teammate's kit or equipment injects on her (The Dahlia's) is taken out of it.
 *
 * IN-GAME CHECK: the E2 and Technique durations are counted at the end of the holder's turns (the script names no moment).
 *
 * NOT MODELLED
 * - E4: converted Break Effect that Fribbels itself adds to her (from no kit here) is not taken out.
 * - A memosprite summoned during the Technique's 2 turns reads its owner's copy of the buff.
 */

const MAX_ENERGY = 140
const BASIC_ENERGY = 20
const SKILL_HIT_ENERGY = 6
const ULT_ENERGY = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_BOUNCE = 15
const B2_TOUGHNESS_BONUS = 1

const DANCER_TURNS = 3
const BOUNCES = 4
const E6_BOUNCES = 2
/** Trace B1: the bonus with 1, 2, 3, 4 and 5 or more enemies. */
const B1_BONUS = [0.6, 0.5, 0.4, 0.3, 0.2] as const
const B3_DELAY = 0.3
const E2_ERR = 0.25
const E2_TURNS = 3
const E4_SHARE = 0.15
const TECHNIQUE_BE = 0.3
const TECHNIQUE_TURNS = 2

const EPS = 1e-9

export const BACKUP_DANCER = 'trailblazerHarmony.backup_dancer'
export const E2_REGEN = 'trailblazerHarmony.e2_regen'
export const TECHNIQUE_BUFF = 'trailblazerHarmony.technique_break_effect'

/** Ability multiples by eidolon (E3: Skill, Talent; E5: Ultimate, Basic ATK). */
export function trailblazerHarmonyScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 0.55 : 0.5,
    talentEnergy: eidolon >= 3 ? 11 : 10,
  }
}

/** The kit under one of the two character ids; their ability ids differ (800501 / 800601), their numbers do not. */
function trailblazerHarmony(characterId: '8005' | '8006'): Kit {
  const skillId = (n: string) => `${characterId}${n}`
  return {
    characterId,
    path: 'Harmony',
    element: 'Imaginary',
    maxEnergy: MAX_ENERGY,
    abilityVersions: [0],
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party } = battle
      const { modifiers, bus } = timeline
      const me = self.key
      const e = self.eidolon
      const lv = levelsOf(self)
      const base = trailblazerHarmonyScalings(e)
      const s = {
        basic: base.basic * lv.ratio('basic', skillId('01'), 0),
        skill: base.skill * lv.ratio('skill', skillId('02'), 0),
        talentEnergy: base.talentEnergy * lv.ratio('talent', skillId('04'), 0),
      }
      // Fribbels applies the Ultimate's Break Effect at the maximum level (K15a).
      const beDelta = lv.delta('ult', skillId('03'), 2)
      const bounces = BOUNCES + (e >= 6 ? E6_BOUNCES : 0)

      const dancer = `${BACKUP_DANCER}:${me}`
      const regen = `${E2_REGEN}:${me}`
      const technique = `${TECHNIQUE_BUFF}:${me}`

      let e1Used = false
      /** E4's Break Effect as last read. */
      let e4BreakEffect = 0
      let started = false
      /** One entry per action in progress: whether it is a summon's. */
      const summonActions: boolean[] = []

      const onField = () => !party.get(me).downed
      const dancing = () => onField() && modifiers.has(me, dancer)

      // ---------------------------------------------------------------- Super Break DMG (Ultimate, trace B1)

      bus.on('actionStarted', ({ summon }) => void summonActions.push(summon !== undefined), { priority: 100 })
      bus.on('actionUsed', () => void summonActions.pop(), { priority: 100 })

      battle.superBreak.grant(`trailblazerHarmony:${me}`, (hit) => {
        if (!dancing() || battle.isSummon(hit.actor) || summonActions.at(-1) === true) return 0
        return 1 + (lv.major(1) ? B1_BONUS[Math.min(B1_BONUS.length, battle.enemies.ids.length) - 1]! : 0)
      })

      bus.on('modifierRemoved', ({ modifier }) => {
        if (modifier.id !== dancer || modifier.target !== me) return
        for (const unit of timeline.units()) if (unit !== me) modifiers.remove(unit, dancer)
      })

      // ---------------------------------------------------------------- Talent and trace B3

      bus.on('weaknessBroken', ({ enemy }) => {
        if (!onField()) return
        party.gainEnergy(me, s.talentEnergy)
        if (lv.major(3)) timeline.delay(enemy, B3_DELAY)
      })

      // ---------------------------------------------------------------- E2

      bus.on('modifierRemoved', ({ modifier }) => {
        if (modifier.id === regen) party.setStats(me, { energyRegen: party.get(me).energyRegen - E2_ERR })
      })

      // ---------------------------------------------------------------- E4

      /** Her Break Effect without what was converted into it, as the script reads it. */
      const ownBreakEffect = () => {
        let value = battle.combatStats(me).BE
        for (const m of battle.members) {
          if (m.key === me) continue
          const states = [m.instance, ...m.equipmentInstances].map((i) => i.teammateState?.(self, battle.primary))
          for (const buff of states.flatMap((state) => state?.injectedBuffs ?? [])) {
            if (buff.stat === 'UNCONVERTIBLE_BREAK_EFFECT' && buff.target === 'team') value -= buff.value
          }
        }
        return value
      }
      const readE4 = () => {
        if (started) e4BreakEffect = onField() ? E4_SHARE * ownBreakEffect() : 0
      }
      if (e >= 4) {
        // Last in line, after whatever the other listeners change.
        const last = { priority: -100 }
        bus.on('turnStart', readE4, last)
        bus.on('actionStarted', readE4, last)
        bus.on('actionUsed', readE4, last)
        bus.on('modifierApplied', ({ modifier }) => void (modifier.target === me && readE4()), last)
        bus.on('modifierRemoved', ({ modifier }) => void (modifier.target === me && readE4()), last)
        bus.on('battleStart', readE4, last)
      }

      // ---------------------------------------------------------------- actions

      const basic = () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
      }

      const skill = () => {
        battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_HIT_ENERGY * (1 + bounces))
        const first = TOUGHNESS_SKILL * (1 + (lv.major(2) ? B2_TOUGHNESS_BONUS : 0))
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [
            { shape: 'single', scaling: s.skill, hit: 0, toughness: first },
            { shape: 'bounce', scaling: s.skill, hits: bounces, hit: 0, toughness: TOUGHNESS_BOUNCE },
          ],
        })
        if (e >= 1 && !e1Used) {
          e1Used = true
          battle.gainSkillPoints(1)
        }
      }

      const ultimate = () => {
        party.setEnergy(me, 0)
        party.gainEnergy(me, ULT_ENERGY)
        modifiers.apply({ id: dancer, target: me, source: me, duration: { turns: DANCER_TURNS, tick: 'turnStart' } })
        // A marker on every other ally: the Ultimate is used on them (Watchmaker reads that). Her own copy holds the countdown.
        for (const m of battle.members) {
          if (party.get(m.key).downed) continue
          for (const unit of [m.key, ...battle.memospritesOf(m.key)]) {
            if (unit !== me && timeline.has(unit)) modifiers.apply({ id: dancer, target: unit, source: me })
          }
        }
      }

      // ---------------------------------------------------------------- kernel state

      /** The Break Effect buffs on `unit` that Fribbels does not add: the level correction and the Technique. */
      const breakEffect = (unit: string): InjectedBuff[] => [
        ...(dancing() ? levelBuff('BREAK_EFFECT', beDelta, 'team', 'Trailblazer Backup Dancer') : []),
        ...(modifiers.has(unit, technique)
          ? [{ stat: 'BREAK_EFFECT' as const, value: TECHNIQUE_BE, target: 'team' as const, label: 'Trailblazer Technique' }]
          : []),
      ]
      const e4Buffs = (): InjectedBuff[] =>
        onField() && e4BreakEffect > 0
          ? (['BREAK_EFFECT', 'UNCONVERTIBLE_BREAK_EFFECT'] as const).map((stat) => ({
              stat,
              value: e4BreakEffect,
              target: 'team' as const,
              label: 'Trailblazer E4',
            }))
          : []

      return {
        actions: {
          basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(me, 'basic', 'basic', basic) },
          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 1 - EPS,
            use: () => battle.performAction(me, 'skill', 'skill', skill),
          },
          ultimate: {
            kind: 'ultimate',
            canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
            use: () => battle.performAction(me, 'ultimate', 'ultimate', ultimate),
          },
        },

        quantities: {
          backup_dancer: () => dancing(),
          backup_dancer_turns_left: () => modifiers.get(me, dancer)?.turnsLeft ?? 0,
        },

        attackerState: () => ({
          characterConditionals: {
            skillHitsOnTarget: bounces,
            backupDancer: dancing(),
            superBreakDmg: false,
            e2EnergyRegenBuff: modifiers.has(me, regen),
          },
          injectedBuffs: breakEffect(me),
        }),

        teammateState: (attacker) => ({
          // Fribbels' E4 slider applies at every eidolon, so it stays at 0 and the buff is injected.
          characterConditionals: { backupDancer: dancing(), superBreakDmg: false, teammateBeValue: 0 },
          injectedBuffs: [...breakEffect(attacker.key), ...e4Buffs()],
        }),

        onBattleStart: ({ techniques }) => {
          if (e >= 2) {
            modifiers.apply({ id: regen, target: me, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
            party.setStats(me, { energyRegen: party.get(me).energyRegen + E2_ERR })
          }
          if (techniques) {
            for (const m of battle.members) {
              modifiers.apply({ id: technique, target: m.key, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
            }
          }
          started = true
          if (e >= 4) readE4()
        },
      }
    },
  }
}

export const TrailblazerHarmony: Kit = trailblazerHarmony('8005')
/** The same kit under the other id (8006). */
export const TrailblazerHarmonyStelle: Kit = trailblazerHarmony('8006')
