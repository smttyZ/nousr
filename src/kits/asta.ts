import type { Battle, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Asta (1009), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1009`), the ability script
 * (`ability-script.mjs 1009`, Avatar_Asta_00_Ability.json) and Fribbels' `conditionals/character/1000/Asta.ts`. Harmony, Fire,
 * 120 energy. Values below are Skill/Talent level 10 (12 with E3) and Ultimate level 10 (12 with E5).
 *
 * - Basic ATK: 100% ATK Fire (110% at E5), +20 energy, +1 Skill Point, toughness 30.
 * - Skill: -1 Skill Point. 50% (55%) on the designated enemy, then 4 more hits (E1: 5) of the same on random enemies. Toughness 30
 *   on the first hit and 15 on each extra one (script: `StanceValue` x 0.5, as Fribbels has it). 6 energy per hit (script:
 *   `SPHitRatio` 1 on every hit), so 30 (36).
 * - Ultimate: costs 120, +5 energy. All allies' SPD +50 (52.8) for 2 turns.
 * - Talent: after she attacks, 1 Charging stack per different enemy hit, 2 for a Fire-weak one, at most 5; all allies' ATK +14%
 *   (15.4%) per stack. From her second turn on, 3 stacks are lost at the start of each of her turns.
 * - Traces: B1 her Basic ATK Burns for 3 turns (80% base chance), Fire DoT of 50% of the Basic ATK's multiple. B2 all allies'
 *   Fire DMG +18% while she is on the field. B3 her DEF +6% per stack.
 * - E1 one more Skill hit. E2 no stacks lost at her next turn after an Ultimate. E3 / E5 levels. E4 Energy Regeneration Rate +15%
 *   at 2 stacks or more. E6 2 stacks lost instead of 3.
 *
 * Text, script and Fribbels:
 * - Stacks are an expected value: an enemy a random hit reaches counts with its chance of being hit (K17), and the cap, the loss and
 *   E4's threshold are applied to that number (DESIGN.md, known approximations).
 * - Fribbels prices the Burn with an 80% base chance, so its damage is cut by Effect Hit Rate and the enemy's Effect RES, as
 *   Jiaoqiu's and Serval's DoTs are. The Burn itself is always applied (debuffs always land).
 * - Fribbels adds B3's DEF whether or not the trace is unlocked: the kit takes it back when it is locked.
 * - The Ultimate's SPD lasts 2 turns, counted at the end of each ally's own turns (the script names no moment). Memosprites get it
 *   (`AllTeamMember`).
 * - E4's Energy Regeneration Rate is applied to the party, so her energy gains use it.
 *
 * IN-GAME CHECK: whether the Technique's attack gives Charging stacks (read as no: the script deals it from a modifier, not as an
 * attack of hers).
 * IN-GAME CHECK: whether the Ultimate's SPD lasts through the 2 turns after the one it is used in (as implemented).
 * IN-GAME CHECK: whether a Burn applied again refreshes to 3 turns (read as yes).
 *
 * NOT MODELLED:
 * - The Technique's 50% ATK hit and its 60 toughness (technique damage stays out, as for the other kits).
 * - B3's DEF against incoming damage: the enemy's hits use the member's own DEF. It does reach the kernel.
 * - A Fire Weakness implanted during the battle (Firefly): the stacks read the scenario's `weaknesses`.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_HIT_ENERGY = 6
const ULT_ENERGY = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_BOUNCE = 15
const SKILL_EXTRA_HITS = 4

const MAX_STACKS = 5
const STACK_LOSS = 3
const E6_LESS_LOSS = 1
const ULT_TURNS = 2
const BURN_TURNS = 3
const BURN_SHARE = 0.5
const B3_DEF = 0.06
const E4_ERR = 0.15
const E4_STACKS = 2

export const ULT_SPD = 'asta.astral_blessing'
/** The Burn's debuff id, before `:<her key>`. */
export const BURN = 'asta.burn'

export function astaScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Talent +2
  const e5 = eidolon >= 5 // Ultimate +2, Basic ATK +1
  return {
    basic: e5 ? 1.1 : 1.0,
    skill: e3 ? 0.55 : 0.5,
    spd: e5 ? 52.8 : 50,
    atkPerStack: e3 ? 0.154 : 0.14,
  }
}

export const Asta: Kit = {
  characterId: '1009',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = astaScalings(e)
    const basicScaling = s.basic * lv.ratio('basic', '100901', 0)
    const skillScaling = s.skill * lv.ratio('skill', '100902', 0)
    const burnScaling = BURN_SHARE * basicScaling
    const extraHits = SKILL_EXTRA_HITS + (e >= 1 ? 1 : 0)
    // Fribbels applies the SPD and the ATK at the maximum level (K15a).
    const spdDelta = lv.delta('ult', '100903', 0)
    const spd = s.spd + spdDelta
    const atkDelta = lv.delta('talent', '100904', 0)

    const burn = `${BURN}:${me}`

    let stacks = 0
    /** E2: her next turn takes no stacks. */
    let keepStacks = false
    /** Her turns so far. */
    let turns = 0
    /** E4's Energy Regeneration Rate is on. */
    let e4On = false

    const down = () => party.get(me).downed
    const current = () => (down() ? 0 : stacks)
    const fireWeak = () => battle.weaknesses === 'all' || battle.weaknesses.includes('Fire')

    const setStacks = (value: number) => {
      stacks = Math.min(MAX_STACKS, Math.max(0, value))
      // An epsilon: a sum of hit chances may fall just short of a whole number.
      const on = e >= 4 && stacks >= E4_STACKS - 1e-9
      if (on === e4On) return
      e4On = on
      party.setStats(me, { energyRegen: party.get(me).energyRegen + (on ? E4_ERR : -E4_ERR) })
    }

    battle.dots.define(burn, { types: ['burn'], deal: kernelDot(battle, me, burn, () => burnScaling) })

    const applyBurn = (enemy: UnitId) =>
      battle.applyDebuff({ id: burn, target: enemy, source: me, duration: { turns: BURN_TURNS, tick: 'turnStart' } })

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me) return
      turns += 1
      const keep = keepStacks
      keepStacks = false
      if (turns === 1 || keep || down()) return
      setStacks(stacks - (STACK_LOSS - (e >= 6 ? E6_LESS_LOSS : 0)))
    })

    // "Gains Charging after attacking": once per attack, over the enemies it hit.
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind === 'trigger' || down()) return
      const hit = action.enemiesHit.reduce((sum, enemy) => sum + action.hitChance[enemy]!, 0)
      if (hit > 0) setStacks(stacks + hit * (fireWeak() ? 2 : 1))
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) setStacks(0)
    })

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{ shape: 'single', scaling: basicScaling, hit: 0, toughness: TOUGHNESS_BASIC }],
        })
        // Script order: the Burn follows the hit.
        if (lv.major(1)) applyBurn(battle.primary)
      })

    /** What the levels below maximum take off Fribbels' buffs (K15a), for `ally`. */
    const levelBuffs = (ally: string): InjectedBuff[] => [
      ...(modifiers.has(ally, ULT_SPD) ? levelBuff('SPD', spdDelta, 'team', 'Asta Ultimate SPD') : []),
      ...levelBuff('ATK_PERCENT', atkDelta * current(), 'team', 'Asta talent ATK'),
    ]

    const conditionals = (ally: string) => ({
      talentBuffStacks: current(),
      ultSpdBuff: modifiers.has(ally, ULT_SPD),
      fireDmgBoost: lv.major(2) && !down(),
    })

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_HIT_ENERGY * (1 + extraHits))
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [
                  { shape: 'single', scaling: skillScaling, hit: 0, toughness: TOUGHNESS_SKILL },
                  { shape: 'bounce', hits: extraHits, scaling: skillScaling, hit: 0, toughness: TOUGHNESS_BOUNCE },
                ],
              })
            }),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              if (e >= 2) keepStacks = true
              for (const m of battle.members) {
                if (party.get(m.key).downed) continue
                for (const unit of [m.key, ...battle.memospritesOf(m.key)]) {
                  if (!timeline.has(unit)) continue
                  modifiers.apply({ id: ULT_SPD, target: unit, source: me, spdFlat: spd, duration: { turns: ULT_TURNS, tick: 'turnEnd' } })
                }
              }
            }),
        },
      },

      quantities: {
        charging: () => current(),
      },

      attackerState: () => ({
        characterConditionals: conditionals(me),
        injectedBuffs: [
          ...levelBuffs(me),
          ...(lv.major(3) ? [] : [{ stat: 'DEF_PERCENT' as const, value: -B3_DEF * current(), target: 'self' as const, label: 'Asta without B3' }]),
        ],
      }),

      teammateState: (attacker) => ({
        characterConditionals: conditionals(attacker.key),
        injectedBuffs: levelBuffs(attacker.key),
      }),
    }
  },
}