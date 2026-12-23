import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { UnitId } from '../engine/events'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Kafka, buffed version 1 (game id 1005, ability_version 1, Fribbels id 1005b1), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1005 --version 1`) and ability script (`ability-script.mjs 1005 --version 1`).
 * Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1000/KafkaB1.ts. Values are E0 (E3 / E5 in brackets).
 *
 * - Energy 120. Basic ATK: 100% (110%) in two hits, +20 energy, +1 Skill Point. Skill: blast 160% / 60% (176% / 66%), +30
 *   energy, -1 Skill Point, then every DoT on the primary deals 75% (78%) of its damage at once and on the adjacent 50% (52%).
 *   Ultimate: costs 120, then +5; 80% (86.4%) to all, then Shock on every enemy, then every DoT on each deals 120% (124%).
 * - Shock: Lightning DoT of 290% (318.275%) ATK at the enemy's turn start, 2 turns (one Shock per Kafka, refreshed).
 *   E6: +156% multiplier and 1 turn longer (additive, script and Fribbels).
 * - Talent: after a teammate's attack, a Follow-Up ATK of 140% (159.6%) on the attacked enemy (the primary if it was hit, else
 *   the one most likely hit), +10 energy, Shock, then (B3) its DoTs deal 80% at once. 2 charges, 1 back at the end of her turn.
 *   An ally "attacks" when an action of theirs makes an attack call that is not a DoT, a Break or Additional DMG; battle
 *   events (Lightning-Lord) and zone triggers do not count, memosprites do (script: `RemoveBattleEvent`).
 * - B1: every ally with Effect Hit Rate 75% or higher has +100% ATK (Fribbels' `ehrBasedBuff`). B3: her Ultimate restores one
 *   charge, the Follow-Up's detonation as above.
 * - E1: every attack of hers first puts "DoT taken +30%" on the enemies it aims at for 2 turns (script: before the damage;
 *   Fribbels). E2: DoT of allies +33% while she stands (Fribbels). E4: 2 energy for each instance of her Shock DoT damage,
 *   detonations and Patience Is All You Need's Erode included (script: any Lightning DoT she owns).
 * - Technique: E1's debuff and Shock on every enemy at the start of battle.
 *
 * Approximation: after a teammate's attack on several enemies the script picks one of them at random; here it is the primary
 * if it was hit, else the likeliest hit.
 * IN-GAME CHECK: when E1's debuff counts down (read as the enemy's turn end).
 *
 * NOT MODELLED:
 * - B2 (energy when a Shocked enemy is defeated; enemies never die).
 * - The technique's own damage; its overworld effect.
 * - Kafka being frozen or otherwise controlled does not stop the Follow-Up (script: aborted).
 * - Weakness Break DoTs (K7b), which would also be detonated.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 10
const E4_ENERGY = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_FUA = 30
const BASIC_HITS = [0.5, 0.5]
const FUA_HITS = [0.15, 0.15, 0.15, 0.15, 0.15, 0.25]

const CHARGES = 2
const SHOCK_TURNS = 2
const E6_SHOCK_TURNS = 1
const E6_SHOCK_DOT = 1.56
const E1_TURNS = 2
const FUA_DETONATION = 0.8

/** Ids before `:<her key>`. */
export const SHOCK = 'kafka.shock'
export const DOT_TAKEN = 'kafka.dot_taken'

export function kafkaScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 1.76 : 1.6,
    skillAdjacent: eidolon >= 3 ? 0.66 : 0.6,
    skillDetonate: eidolon >= 3 ? 0.78 : 0.75,
    skillDetonateAdjacent: eidolon >= 3 ? 0.52 : 0.5,
    ult: eidolon >= 5 ? 0.864 : 0.8,
    ultDetonate: eidolon >= 5 ? 1.24 : 1.2,
    dot: eidolon >= 5 ? 3.18275 : 2.9,
    fua: eidolon >= 5 ? 1.596 : 1.4,
  }
}

export const Kafka: Kit = {
  characterId: '1005',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  // The buffed version (Nova Flare, Fribbels' 1005b1).
  abilityVersions: [1],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = kafkaScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '1100501', 0),
      skill: base.skill * lv.ratio('skill', '1100502', 0),
      skillDetonate: base.skillDetonate * lv.ratio('skill', '1100502', 1),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '1100502', 2),
      skillDetonateAdjacent: base.skillDetonateAdjacent * lv.ratio('skill', '1100502', 3),
      ult: base.ult * lv.ratio('ult', '1100503', 0),
      dot: base.dot * lv.ratio('ult', '1100503', 3) + (e >= 6 ? E6_SHOCK_DOT : 0),
      ultDetonate: base.ultDetonate * lv.ratio('ult', '1100503', 4),
      fua: base.fua * lv.ratio('talent', '1100504', 0),
    }
    const shockTurns = SHOCK_TURNS + (e >= 6 ? E6_SHOCK_TURNS : 0)

    const shock = `${SHOCK}:${me}`
    const dotTaken = `${DOT_TAKEN}:${me}`
    let charges = CHARGES
    /** One per action in progress: whether a teammate's is a candidate, and whether it has attacked. */
    const frames: { eligible: boolean, attacked: boolean }[] = []

    const alive = () => !battle.party.get(me).downed

    battle.dots.define(shock, { types: ['shock'], deal: kernelDot(battle, me, shock, () => s.dot) })

    const applyShock = (enemy: UnitId) =>
      battle.applyDebuff({ id: shock, target: enemy, source: me, duration: { turns: shockTurns, tick: 'turnStart' } })
    const applyE1 = (enemies: readonly UnitId[]) => {
      if (e < 1) return
      for (const enemy of enemies) {
        battle.applyDebuff({ id: dotTaken, target: enemy, source: me, duration: { turns: E1_TURNS, tick: 'turnEnd' } })
      }
    }

    const followUp = (hitChance: Record<UnitId, number>) => {
      if (charges < 1 || !alive()) return
      const hit = Object.keys(hitChance)
      const target = hit.includes(battle.primary)
        ? battle.primary
        : hit.reduce((best, id) => (hitChance[id]! > hitChance[best]! ? id : best), hit[0]!)
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        charges -= 1
        battle.party.gainEnergy(me, FUA_ENERGY)
        applyE1([target])
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{ shape: 'single', scaling: s.fua, target, hit: 0, toughness: TOUGHNESS_FUA, toughnessHits: FUA_HITS }],
        })
        applyShock(target)
        if (lv.major(3)) battle.dots.detonate(target, FUA_DETONATION, me)
      })
    }

    timeline.bus.on('actionStarted', ({ actor, kind, summon }) => {
      frames.push({ eligible: actor !== me && kind !== 'trigger' && summon === undefined, attacked: false })
    })
    timeline.bus.on('attackResolved', ({ ability, parts }) => {
      const frame = frames.at(-1)
      if (!frame || ability === 'DOT' || ability === 'BREAK' || ability === 'EXTRA') return
      if (parts.some((p) => p.additional !== true)) frame.attacked = true
    })
    timeline.bus.on('actionUsed', (action) => {
      const frame = frames.pop()
      if (frame?.eligible && frame.attacked && action.enemiesHit.length > 0) followUp(action.hitChance)
    })
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === me) charges = Math.min(CHARGES, charges + 1)
    })

    // E4: every DoT she owns is a Shock (hers, or Patience Is All You Need's Erode).
    if (e >= 4) {
      timeline.bus.on('dotDealt', (dot) => {
        if (dot.source === me && alive()) battle.party.gainEnergy(me, E4_ENERGY * dot.chance)
      })
    }

    const enemyState = (enemy: UnitId) => ({
      characterConditionals: {
        ehrBasedBuff: lv.major(1) && alive(),
        e1DotDmgReceivedDebuff: certain(battle.presence(enemy, dotTaken)),
        e2TeamDotDmg: alive(),
      },
    })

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
              applyE1([target])
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_HITS }],
              })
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
              const adjacent = battle.adjacentEnemies(target)
              applyE1([target, ...adjacent])
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{
                  shape: 'blast',
                  scaling: s.skill,
                  adjacent: s.skillAdjacent,
                  target,
                  hit: 0,
                  toughness: TOUGHNESS_SKILL,
                  adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                }],
              })
              battle.dots.detonate(target, s.skillDetonate, me)
              for (const enemy of adjacent) battle.dots.detonate(enemy, s.skillDetonateAdjacent, me)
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
              applyE1(enemies)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              for (const enemy of enemies) applyShock(enemy)
              for (const enemy of enemies) battle.dots.detonate(enemy, s.ultDetonate, me)
              if (lv.major(3)) charges = Math.min(CHARGES, charges + 1)
            }),
        },
      },

      quantities: {
        talent_charges: () => charges,
        /** The chance the primary target has her Shock. */
        shocked: () => battle.presence(battle.primary, shock),
      },

      attackerState: (enemy) => {
        const state = enemyState(enemy)
        return { characterConditionals: { ...state.characterConditionals, tickCoefficient: 1 } }
      },

      teammateState: (_attacker, enemy) => enemyState(enemy),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        applyE1(battle.enemies.ids)
        for (const enemy of battle.enemies.ids) applyShock(enemy)
      },
    }
  },
}
