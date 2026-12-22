import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { ASHEN_ROAST } from '../equipment/dotStates'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Jiaoqiu (1218), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1218`). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1200/Jiaoqiu.ts. Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 100. Basic ATK: 100% (110%), +20 energy, +1 Skill Point. Skill: blast 150% / 90% (165% / 99%), +30 energy,
 *   -1 Skill Point, 1 Ashen Roast on the primary target. Ultimate: costs 100, then +5.
 * - Talent: a Basic ATK, Skill or Ultimate hit gives each enemy hit 1 Ashen Roast (E1: 2). 1 stack: +15% DMG taken,
 *   each further stack +5% (16.5%, 5.5%). Cap 5 (E6: 9), 2 turns, refreshed by every application. A roasted enemy is
 *   also Burned: Fire DoT of 180% ATK (198%) at the start of each of its turns (E2: +300% of ATK).
 * - Ultimate, in this order: every enemy's stacks become the highest on the field; the Zone opens; 100% (108%) AoE; then
 *   the Talent's stack (so the levelling is to the highest before this hit adds its own).
 * - Zone: 3 turns, counted down at the start of each of his turns; dispelled if he is downed. Enemies take 15% (16.2%)
 *   more Ultimate DMG. An enemy that acts gets 1 Ashen Roast (60% base chance, `ZONE_TRIGGER_CHANCE`), once per enemy
 *   per turn and 6 times per Ultimate. It is a modifier on him, so it goes when a downed Jiaoqiu leaves the timeline. "Acts" is `enemyAttack`: a skipped turn (Freeze) triggers nothing.
 * - E1: allies deal 40% more DMG to roasted enemies (Fribbels). E2: DoT +300% of ATK. E6: cap 9, -3% All-Type RES per stack.
 * - Traces: Pyre Cleanse, 15 energy at the start of battle. Hearth Kindle, +60% ATK per full 15% of EHR over 80%, at most
 *   240% (Fribbels). Seared Scent: enemies entering mid-battle; none do.
 * - Technique: 1 Ashen Roast on every enemy at the start of battle. Not the Talent, so E1 adds nothing.
 *
 * Ashen Roast is one debuff per enemy (`jiaoqiu.ashen_roast:<key>`), its count in `stacks`; it is also his DoT
 * (`equipment/dotStates.ts`). Every application goes through `Battle.applyDebuff` inside an action, which is what
 * Acheron's talent listens to. The Zone's trigger happens on an enemy's turn, so it is logged as an action of his own,
 * `zone_ashen_roast` (kind `trigger`, no hits, no damage): Acheron gains from it. The technique is applied outside any
 * action, as Welt's is.
 *
 * The DoT is the kernel's own 'DOT' ability, priced with his live stats and the enemy's state as it is at the start of the
 * turn, before this turn's countdown. It is booked outside any action (the run's `unattributed`), and marked
 * `additional`, so that nothing reads it as an ally attacking. Fribbels multiplies it by
 * min(1, (1 + EHR) x 0.7) for the default 30% Effect RES: 1 from 43% EHR.
 *
 * Toughness (K7), internal units: Basic 30, Skill 60 / 30 adjacent, Ultimate 60 to every enemy. The DoT removes none.
 *
 * The DoT's 2-turn count (settled by the ability script, `ability-script.mjs 1218`: same countdown moment as the Zone, ModifierPhase1End):
 * dealt and then counted down at the start of the enemy's turn, so one
 * application ticks twice and is gone before the enemy's second action.
 * IN-GAME CHECK: whether the DoT on a broken enemy ticks before its toughness refills. Read as after (not broken).
 * IN-GAME CHECK: whether a Skill or Ultimate's own stacks raise that attack's damage. Read as no (applied after the hit).
 * IN-GAME CHECK: E1's +1. Read as only the Talent's application, not the Skill's own stack, the Zone's or the technique's.
 * IN-GAME CHECK: whether Ashen Roast counts as one debuff or two (the Burn) for debuff counts. Read as one.
 * IN-GAME CHECK: whether the Zone's trigger gives Acheron a Slashed Dream. Read as yes.
 * The Zone's trigger lands before the enemy's attack (settled by the ability script: OnBeforeSkillUse).
 *
 * NOT MODELLED:
 * - The technique's 100% ATK hit (technique damage stays out, 2026-11-12).
 * - E4 (enemy ATK -15% in the Zone): enemy damage uses the profile's ATK, as for Silver Wolf's ATK Bug.
 * - E6's transfer of stacks when an enemy is defeated (enemies never die, S6).
 * - Seared Scent (no enemy enters mid-battle).
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const START_ENERGY = 15

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60

const ROAST_TURNS = 2
const ZONE_TURNS = 3
const ZONE_MAX_TRIGGERS = 6
/**
 * The chance the Zone's "60% base chance" succeeds. 1: debuffs always land (DESIGN.md, decision 4; Welt's 75% slow is
 * read the same way). The game's own odds are min(1, 0.6 x (1 + EHR) x (1 - Effect RES)), which is 1 from 139% EHR
 * against 30% Effect RES.
 */
const ZONE_TRIGGER_CHANCE = 1
const E2_DOT = 3.0

const ZONE = 'jiaoqiu.zone'

/** Ability multiples and vulnerabilities by eidolon. E3 raises the Skill and Basic ATK, E5 the Ultimate and Talent. */
export function jiaoqiuScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skillMain: eidolon >= 3 ? 1.65 : 1.5,
    skillAdjacent: eidolon >= 3 ? 0.99 : 0.9,
    ult: eidolon >= 5 ? 1.08 : 1.0,
    zoneVulnerability: eidolon >= 5 ? 0.162 : 0.15,
    roastVulnerability: eidolon >= 5 ? 0.165 : 0.15,
    roastStep: eidolon >= 5 ? 0.055 : 0.05,
    dot: eidolon >= 5 ? 1.98 : 1.8,
  }
}

export const Jiaoqiu: Kit = {
  characterId: '1218',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = jiaoqiuScalings(e)
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '121801', 0),
      skillMain: base.skillMain * lv.ratio('skill', '121802', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '121802', 1),
      ult: base.ult * lv.ratio('ult', '121803', 0),
      dot: base.dot * lv.ratio('talent', '121804', 5),
    }
    const dotScaling = s.dot + (e >= 2 ? E2_DOT : 0)
    const zoneDelta = lv.delta('ult', '121803', 2)
    const roastDelta = lv.delta('talent', '121804', 1)
    const stepDelta = lv.delta('talent', '121804', 2)
    const maxStacks = e >= 6 ? 9 : 5
    const talentStacks = e >= 1 ? 2 : 1
    const roast = `${ASHEN_ROAST}:${me}`
    const zone = `${ZONE}:${me}`

    let zoneTriggers = 0
    /** Enemies the Zone has already triggered on in their current turn. */
    const triggered = new Set<UnitId>()

    const held = (enemy: UnitId) => timeline.modifiers.get(enemy, roast)
    const stacks = (enemy: UnitId) => held(enemy)?.stacks ?? 0

    /**
     * `n` more stacks on `enemy` with probability `chance`. The modifier's `chance` is that it is there at all and its
     * `stacks` the expected count when it is (exact for chance 1, the only case today).
     */
    const addRoast = (enemy: UnitId, n: number, chance = 1) => {
      const before = held(enemy)
      const was = before?.chance ?? 0
      const present = 1 - (1 - was) * (1 - chance)
      const count = (was * (before?.stacks ?? 0) + chance * n) / present
      battle.applyDebuff({
        id: roast,
        target: enemy,
        source: me,
        stacks: Math.min(maxStacks, count),
        chance,
        duration: { turns: ROAST_TURNS, tick: 'turnStart' },
      })
    }

    // The Burn: at the start of each roasted enemy's turn.
    timeline.bus.on('turnStart', (turn) => {
      if (!battle.enemies.has(turn.unit)) return
      triggered.delete(turn.unit)
      if (!held(turn.unit)) return
      battle.attack({
        attacker: me,
        ability: 'DOT',
        parts: [{
          shape: 'single',
          target: turn.unit,
          scaling: dotScaling,
          hit: 0,
          additional: true,
          worldWeight: () => battle.presence(turn.unit, roast),
        }],
      })
    })

    timeline.bus.on('enemyAttack', ({ enemy }) => {
      if (!timeline.modifiers.has(me, zone) || zoneTriggers >= ZONE_MAX_TRIGGERS || triggered.has(enemy)) return
      zoneTriggers += 1
      triggered.add(enemy)
      battle.performAction(me, 'zone_ashen_roast', 'trigger', () => addRoast(enemy, 1, ZONE_TRIGGER_CHANCE))
    })

    /** What Fribbels and the level corrections need about `enemy`, for his damage and his teammates' alike. */
    const enemyState = (enemy: UnitId) => {
      const roasted = certain(battle.presence(enemy, roast))
      const count = roasted ? stacks(enemy) : 0
      const inZone = timeline.modifiers.has(me, zone)
      return {
        characterConditionals: { ashenRoastStacks: count, ultFieldActive: inZone, e1DmgBoost: true, e6ResShred: true },
        injectedBuffs: [
          ...(count > 0 ? levelBuff('VULNERABILITY', roastDelta + (count - 1) * stepDelta, 'team', 'Jiaoqiu Ashen Roast') : []),
          ...(inZone ? levelBuff('VULNERABILITY', zoneDelta, 'team', 'Jiaoqiu Zone', { damageType: 'ULT' }) : []),
        ],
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
              battle.party.gainEnergy(me, BASIC_ENERGY)
              const target = battle.primary
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
              addRoast(target, talentStacks)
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
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{
                  shape: 'blast',
                  scaling: s.skillMain,
                  adjacent: s.skillAdjacent,
                  target,
                  hit: 0,
                  toughness: TOUGHNESS_SKILL,
                  adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                }],
              })
              // The Skill's own stack and the Talent's on the primary; the Talent's on the adjacent enemies.
              addRoast(target, 1 + talentStacks)
              for (const enemy of battle.adjacentEnemies(target)) addRoast(enemy, talentStacks)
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
              const highest = Math.max(0, ...enemies.map(stacks))
              if (highest > 0) for (const enemy of enemies) addRoast(enemy, highest - stacks(enemy))
              zoneTriggers = 0
              timeline.modifiers.apply({ id: zone, target: me, source: me, duration: { turns: ZONE_TURNS, tick: 'turnStart' } })
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              for (const enemy of enemies) addRoast(enemy, talentStacks)
            }),
        },
      },

      quantities: {
        /** Ashen Roast stacks on the primary target. */
        ashen_roast: () => stacks(battle.primary),
        zone_active: () => timeline.modifiers.has(me, zone),
        zone_triggers_left: () => ZONE_MAX_TRIGGERS - zoneTriggers,
      },

      attackerState: (enemy) => {
        const state = enemyState(enemy)
        return { ...state, characterConditionals: { ...state.characterConditionals, ehrToAtkBoost: lv.major(2), e2Dot: true } }
      },

      teammateState: (_attacker, enemy) => enemyState(enemy),

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) battle.party.gainEnergy(me, START_ENERGY)
        if (techniques) for (const enemy of battle.enemies.ids) addRoast(enemy, 1)
      },
    }
  },
}
