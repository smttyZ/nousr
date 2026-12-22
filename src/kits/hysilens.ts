import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { DotType } from '../battle/dots'
import type { UnitId } from '../engine/events'
import { CHANCE_EPSILON } from '../engine/modifiers'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Hysilens (1410), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1410`) and ability script
 * (`ability-script.mjs 1410`). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1400/Hysilens.ts.
 * Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 110. Basic ATK: 100% (110%), +20 energy, +1 Skill Point. Skill: all enemies, first +20% (22%) DMG taken for 3 turns,
 *   then 140% (154%), +30 energy, -1 Skill Point.
 * - Ultimate (costs 110, then +5), in the script's order: the Zone is deployed; 200% (216%) to all enemies; then (trace B2) every
 *   DoT on each enemy deals 150% of its damage at once. The talent's state from this attack is on before the detonation.
 * - Zone: 3 turns, counted down at the start of her turns; gone if she is downed. Enemies in it: DEF -25% (27%), ATK -15%.
 *   For every DoT instance an enemy takes, she deals a Physical DoT of 80% (88%) ATK, at the start of that enemy's turn (after its
 *   DoTs) and after each ally attack; at most 8 per such window and enemy (the script resets its count for every window), and its
 *   own instances do not count. E4: -20% All-Type RES. E6: cap 12, multiple +20%. It is deployed at the start of battle
 *   (trace B1), and every deployment recovers 1 Skill Point (B1).
 * - Talent: an ally attack gives each enemy hit one of Wind Shear, Bleed, Burn, Shock, preferring one the enemy does not have.
 *   Once per attack and enemy, BEFORE the hit lands (script: OnListenBeforeBeingHit). Summons do not trigger it, nor the Zone
 *   (script: battle event entities are excluded). Each lasts 2 turns and deals at the start of the enemy's turn, before that
 *   countdown: 25% (27.5%) ATK; Bleed 20% of the enemy's Max HP, at most that same multiple of ATK. E1: each application also
 *   gives a second, coexisting copy of the same state, and DoT of all allies is 116% (Fribbels).
 * - Trace B3: +15% DMG per 10% Effect Hit Rate above 60%, at most 90% (Fribbels). E2: also for the other allies while the Zone is up.
 * - Technique: each enemy gets 2 different states at the start of battle. E1 copies them too (script: the maze template).
 * - Cyrene's Ode to Ocean (`Battle.cyreneEffect`): DMG +120% (132%, Fribbels), +60 energy after her next attack (once), and after
 *   her Basic ATK / Skill the DoTs on the enemies attacked deal 60% / 80% (66% / 88%) at once.
 *
 * Which state the talent picks (K22): each application raises a state's presence by (1 - p) x E[1 / states absent], with the
 * other three taken as independent. The expected number of states is close to the game's, not exact (the game is certain to have
 * all four after four applications; here about 3.6 are expected). When all four are certain, the one with the fewest turns left is
 * refreshed. A state applied with a chance below 1 gets a fresh duration as a whole (the K22 approximation).
 *
 * Her own attacks put the state on before the hit. Another ally's attack gets it when its attack call ends (`attackResolved`): the
 * hit that applies it does not yet see it.
 *
 * IN-GAME CHECK: whether the Zone's debuff counts as a debuff she inflicts (Acheron, Why Does the Ocean Sing). Read as yes.
 * IN-GAME CHECK: how long the Skill's vulnerability counts. Read as the enemy's turn end.
 * IN-GAME CHECK: whether the technique's states get E1's copies. Read as yes (script).
 * IN-GAME CHECK: whether Lightning-Lord's attacks give a state and set off the Zone. Read as no (script).
 * IN-GAME CHECK: whether the Ode's 60 energy is raised by Energy Regeneration Rate. Read as yes ("regenerates").
 *
 * NOT MODELLED:
 * - The Zone's ATK -15% (enemy damage uses the profile's ATK).
 * - The technique's effect on the overworld; only the two states.
 * - The script also counts Cyrene's hits as DoT instances for the Zone while she has Cyrene's effect; the text says nothing of it.
 * - Weakness Break DoTs (K7b), which would also count for the Zone.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ODE_ENERGY = 60

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_ULT = 60

const ZONE_TURNS = 3
const VULN_TURNS = 3
const STATE_TURNS = 2
const BLEED_HP = 0.2
const DETONATION = 1.5
const E6_ZONE_DOT = 0.2

/** Ids before `:<her key>`. */
export const ZONE = 'hysilens.zone'
export const ZONE_DEF = 'hysilens.zone_def'
export const SKILL_VULN = 'hysilens.skill_vuln'
export const ZONE_DOT = 'hysilens.zone_dot'
export const STATE_TYPES: readonly DotType[] = ['windShear', 'bleed', 'burn', 'shock']
export const stateId = (type: DotType, me: string, copy = false) => `hysilens.${type}${copy ? '_e1' : ''}:${me}`

/** Position of each state in Fribbels' DOT hit list: Fire, Wind, Lightning, Physical, then the Zone's Physical. */
const DOT_HIT: Record<DotType, number> = { burn: 0, windShear: 1, shock: 2, bleed: 3 }
const ZONE_HIT = 4

export function hysilensScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 5 ? 1.54 : 1.4,
    vuln: eidolon >= 5 ? 0.22 : 0.2,
    ult: eidolon >= 3 ? 2.16 : 2.0,
    defDown: eidolon >= 3 ? 0.27 : 0.25,
    zoneDot: (eidolon >= 3 ? 0.88 : 0.8) + (eidolon >= 6 ? E6_ZONE_DOT : 0),
    state: eidolon >= 5 ? 0.275 : 0.25,
  }
}

/** One ally action in progress, as far as the talent and the Zone care. */
interface Frame {
  eligible: boolean
  attacked: boolean
  /** Per enemy, the chance this action has given it a state. */
  given: Map<UnitId, number>
  /** Per enemy, the chance the current attack call hit it. */
  hits: Map<UnitId, number>
}

export const Hysilens: Kit = {
  characterId: '1410',
  path: 'Nihility',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = hysilensScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '141001', 0),
      skill: base.skill * lv.ratio('skill', '141002', 0),
      ult: base.ult * lv.ratio('ult', '141003', 0),
      zoneDot: (base.zoneDot - (e >= 6 ? E6_ZONE_DOT : 0)) * lv.ratio('ult', '141003', 3) + (e >= 6 ? E6_ZONE_DOT : 0),
      state: base.state * lv.ratio('talent', '141004', 1),
      bleedCap: base.state * lv.ratio('talent', '141004', 3),
    }
    const vulnDelta = lv.delta('skill', '141002', 2)
    const defDelta = lv.delta('ult', '141003', 2)
    const zoneCap = e >= 6 ? 12 : 8

    const zone = `${ZONE}:${me}`
    const zoneDef = `${ZONE_DEF}:${me}`
    const skillVuln = `${SKILL_VULN}:${me}`
    const zoneDot = `${ZONE_DOT}:${me}`

    const frames: Frame[] = []
    /** Per enemy, the DoT instances the Zone has seen in the current window. */
    const pending = new Map<UnitId, number>()
    /** Her Effect Hit Rate, read outside pricing, for E2's share to the team. */
    let ehr = 0
    let odeSpent = false

    const alive = () => !battle.party.get(me).downed
    const zoneUp = () => timeline.modifiers.has(me, zone)
    const readEhr = () => {
      if (e >= 2 && alive()) ehr = battle.combatStats(me).EHR
    }

    // ---- the four states

    for (const type of STATE_TYPES) {
      const multiple = (enemy: UnitId): number => {
        if (type !== 'bleed') return s.state
        return Math.min(s.bleedCap, (BLEED_HP * battle.enemyHp(enemy).max) / battle.combatStats(me).ATK)
      }
      for (const copy of e >= 1 ? [false, true] : [false]) {
        const id = stateId(type, me, copy)
        battle.dots.define(id, { types: [type], deal: kernelDot(battle, me, id, multiple, DOT_HIT[type]) })
      }
    }

    const stateSpecs = (enemy: UnitId, type: DotType) =>
      (e >= 1 ? [false, true] : [false]).map((copy) => ({
        id: stateId(type, me, copy),
        target: enemy,
        source: me,
        duration: { turns: STATE_TURNS, tick: 'turnStart' as const },
      }))

    /** The talent's one state on `enemy`, the attack having hit it with probability `landing`. */
    const giveState = (enemy: UnitId, landing: number) => {
      if (!(landing > CHANCE_EPSILON)) return
      const present = STATE_TYPES.map((type) => battle.presence(enemy, stateId(type, me)))
      let targets: { type: DotType, chance: number }[]
      if (present.every((p) => certain(p))) {
        const left = (type: DotType) => timeline.modifiers.get(enemy, stateId(type, me))!.turnsLeft!
        const oldest = STATE_TYPES.reduce((a, b) => (left(b) < left(a) ? b : a))
        targets = [{ type: oldest, chance: landing }]
      } else {
        // A state that is certainly there is not preferred over an absent one: only the others can rise.
        targets = STATE_TYPES.flatMap((type, i) => {
          if (certain(present[i]!)) return []
          // E[1 / states absent] given this one is absent, over the other three.
          let spread = [1]
          present.forEach((p, j) => {
            if (j === i) return
            const next = new Array<number>(spread.length + 1).fill(0)
            spread.forEach((q, k) => {
              next[k]! += q * p
              next[k + 1]! += q * (1 - p)
            })
            spread = next
          })
          const share = spread.reduce((sum, q, absent) => sum + q / (1 + absent), 0)
          return [{ type, chance: landing * share }]
        })
      }
      let first = true
      for (const { type, chance } of targets) {
        for (const spec of stateSpecs(enemy, type)) {
          // The action's `debuffChance` is the chance the talent applied at all: counted once, on the first.
          battle.applyRandomDebuff([spec], first ? landing : 2 * CHANCE_EPSILON, Math.min(1, chance))
          first = false
        }
      }
    }

    /** Gives the state at most once per action and enemy (the script's first-hit flag). */
    const inflict = (enemy: UnitId, chance: number) => {
      const frame = frames.at(-1)
      if (!frame || !alive()) return
      const before = frame.given.get(enemy) ?? 0
      const added = chance * (1 - before)
      if (added <= CHANCE_EPSILON) return
      frame.given.set(enemy, before + added)
      giveState(enemy, added)
    }

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (frames.length === 0) pending.clear()
      frames.push({ eligible: kind !== 'trigger' && !battle.isSummon(actor), attacked: false, given: new Map(), hits: new Map() })
      readEhr()
    })
    const isAttack = (ability: string) => ability !== 'DOT' && ability !== 'BREAK' && ability !== 'EXTRA'
    timeline.bus.on('damageDealt', (hit) => {
      if (isAttack(hit.ability) && hit.kind === undefined) frames.at(-1)?.hits.set(hit.enemy, hit.chance)
    })
    timeline.bus.on('attackResolved', ({ ability, parts }) => {
      const frame = frames.at(-1)
      if (!frame) return
      if (!isAttack(ability)) return
      const hits = [...frame.hits]
      frame.hits.clear()
      if (!frame.eligible || parts.every((p) => p.additional === true)) return
      frame.attacked = true
      for (const [enemy, chance] of hits) inflict(enemy, chance)
    })

    // ---- the Zone

    const flush = (enemy: UnitId) => {
      let left = Math.min(zoneCap, pending.get(enemy) ?? 0)
      pending.delete(enemy)
      if (!zoneUp() || !alive()) return
      for (; left > 1e-9; left -= 1) {
        const weight = Math.min(1, left)
        battle.dots.extra(enemy, me, zoneDot, weight, () =>
          battle.attack({
            attacker: me,
            ability: 'DOT',
            parts: [{ shape: 'single', target: enemy, scaling: s.zoneDot * weight, hit: ZONE_HIT, additional: true }],
          }))
      }
    }

    timeline.bus.on('dotDealt', (dot) => {
      if (dot.id === zoneDot || !zoneUp()) return
      pending.set(dot.enemy, (pending.get(dot.enemy) ?? 0) + dot.chance)
    })
    // The battle deals the DoTs on `turnStart` after the kits subscribed: clear before it, deal the Zone's after it.
    timeline.bus.on('turnStart', (turn) => {
      if (battle.enemies.has(turn.unit)) pending.delete(turn.unit)
      readEhr()
    })
    timeline.bus.on('turnStart', (turn) => {
      if (battle.enemies.has(turn.unit)) flush(turn.unit)
    }, { priority: -1 })

    const deployZone = () => {
      timeline.modifiers.apply({ id: zone, target: me, source: me, duration: { turns: ZONE_TURNS, tick: 'turnStart' } })
      for (const enemy of battle.enemies.ids) battle.applyDebuff({ id: zoneDef, target: enemy, source: me })
      if (lv.major(1)) battle.gainSkillPoints(1, me)
      readEhr()
    }
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id !== zone) return
      for (const enemy of battle.enemies.ids) timeline.modifiers.remove(enemy, zoneDef)
    })

    timeline.bus.on('actionUsed', (action) => {
      const frame = frames.pop()
      if (!frame?.attacked) return
      for (const enemy of battle.enemies.ids) flush(enemy)
      if (action.actor === me && !odeSpent && alive() && battle.cyreneEffect(me).active) {
        odeSpent = true
        battle.party.gainEnergy(me, ODE_ENERGY)
      }
    })

    /** Cyrene's Ode: the DoTs on the enemies she attacked deal part of their damage at once. */
    const odeDetonate = (enemies: readonly UnitId[], kind: 'basic' | 'skill') => {
      const cyrene = battle.cyreneEffect(me)
      if (!cyrene.active) return
      const share = kind === 'basic' ? (cyrene.upgraded ? 0.66 : 0.6) : cyrene.upgraded ? 0.88 : 0.8
      for (const enemy of enemies) battle.dots.detonate(enemy, share, me)
    }

    // ---- pricing

    const enemyState = (enemy: UnitId) => {
      const vulnerable = certain(battle.presence(enemy, skillVuln))
      const inZone = certain(battle.presence(enemy, zoneDef))
      return {
        characterConditionals: { skillVulnerability: vulnerable, ultZone: inZone, e4ResPen: inZone, e1Buffs: alive() },
        injectedBuffs: [
          ...(vulnerable ? levelBuff('VULNERABILITY', vulnDelta, 'team', 'Hysilens Skill') : []),
          ...(inZone ? levelBuff('DEF_PEN', defDelta, 'team', 'Hysilens Zone') : []),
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
              inflict(target, 1)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
              odeDetonate([target], 'basic')
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              const enemies = battle.enemies.ids
              for (const enemy of enemies) {
                battle.applyDebuff({ id: skillVuln, target: enemy, source: me, duration: { turns: VULN_TURNS, tick: 'turnEnd' } })
              }
              for (const enemy of enemies) inflict(enemy, 1)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }] })
              odeDetonate(enemies, 'skill')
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
              deployZone()
              for (const enemy of enemies) inflict(enemy, 1)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              if (lv.major(2)) for (const enemy of enemies) battle.dots.detonate(enemy, DETONATION, me)
            }),
        },
      },

      quantities: {
        zone_active: () => zoneUp(),
        zone_turns: () => timeline.modifiers.get(me, zone)?.turnsLeft ?? 0,
        /** The expected number of her states on the primary target, copies included. */
        dot_states: () =>
          STATE_TYPES.reduce((sum, type) => sum + battle.presence(battle.primary, stateId(type, me)) + battle.presence(battle.primary, stateId(type, me, true)), 0),
      },

      attackerState: (enemy) => {
        const state = enemyState(enemy)
        return {
          ...state,
          characterConditionals: {
            ...state.characterConditionals,
            // The Zone's instance count only sets the multiple of a hit that is priced per 100%.
            ultDotStacks: zoneCap,
            e6Buffs: true,
            ehrToDmg: lv.major(3),
            dotDetonation: false,
            tickCoefficient: 1,
            cyreneSpecialEffect: battle.cyreneEffect(me).active,
          },
        }
      },

      teammateState: (_attacker, enemy) => {
        const state = enemyState(enemy)
        const shared = e >= 2 && lv.major(3) && alive() && zoneUp()
        return {
          ...state,
          characterConditionals: { ...state.characterConditionals, e2TeammateEhr: shared ? Math.min(1.2, Math.max(0, ehr)) : 0 },
        }
      },

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) deployZone()
        if (!techniques) return
        for (const enemy of battle.enemies.ids) {
          // 2 different states of the 4: each with 1/2.
          battle.applyRandomDebuff(STATE_TYPES.flatMap((type) => stateSpecs(enemy, type)), 1, 0.5)
        }
      },
    }
  },
}
